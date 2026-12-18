import Groq from "groq-sdk";
import ragContextConfig from "../config/ragContext.config.js";
import { extractTitleAndAnswer, sanitizeChatTitle } from "../utils/chatTitle.js";
import { estimateTokens, truncateToTokenBudget } from "../utils/tokenBudget.js";
import { normalizeUsageMetrics } from "./usage.service.js";

const getGroqClient = () => {
  const apiKey = process.env.GROQ_API_KEY;

  if (!apiKey) {
    throw new Error("GROQ_API_KEY is missing from .env");
  }

  return new Groq({
    apiKey,
    timeout: ragContextConfig.groqTimeoutMs,
    maxRetries: 2,
  });
};

const normalizeConversationHistory = (conversationHistory = []) => {
  if (!Array.isArray(conversationHistory)) {
    return [];
  }

  return conversationHistory
    .filter(
      (msg) =>
        msg &&
        (msg.role === "user" || msg.role === "assistant") &&
        typeof msg.content === "string" &&
        msg.content.trim().length > 0
    )
    .map((msg) => ({
      role: msg.role,
      content: msg.content.trim(),
    }));
};

const buildCompletionMessages = ({
  question,
  context = "",
  conversationHistory = [],
  summary = "",
  includeTitle = false,
  hasRetrievedDocs = Boolean(context && context.trim()),
}) => {
  if (!question || !question.trim()) {
    throw new Error("Question is required");
  }

  const titleInstruction = includeTitle
    ? `
On the very first line of your response, output:
TITLE: <concise 3-7 word conversation title summarizing the user's question>
Then leave one blank line and write your answer.`
    : "";

  const systemPrompt = `You are DevPilot AI, a document-based project assistant.
Follow these rules strictly:
1. Use uploaded documents supplied in the retrieved document context as the factual source for document-related answers.
2. Use the rolling conversation summary and recent conversation history to resolve references, pronouns, and follow-up questions.
3. Never invent facts about uploaded documents.
4. If the retrieved documents do not contain the requested document information, clearly state that the uploaded documents do not provide enough information.
5. If the question is conversational or refers to prior discussion, answer using the available conversation context appropriately.
6. Do not confuse previous assistant statements with verified document evidence.
7. Never claim a document supports information that was not retrieved in the current document context.${titleInstruction}`;

  const messages = [
    {
      role: "system",
      content: systemPrompt,
    },
  ];

  if (typeof summary === "string" && summary.trim()) {
    messages.push({
      role: "system",
      content: `Rolling summary of earlier conversation (for conversational continuity; not verified document evidence):\n${summary.trim()}`,
    });
  }

  const historyMessages = normalizeConversationHistory(conversationHistory);
  messages.push(...historyMessages);

  const documentBlock =
    hasRetrievedDocs && context && context.trim()
      ? context.trim()
      : "[No relevant document chunks were retrieved from the workspace for this query.]";

  messages.push({
    role: "user",
    content: `Retrieved document context:
${documentBlock}

Current question:
${question.trim()}`,
  });

  return messages;
};

const estimateMessagesPromptTokens = (messages) => {
  return messages.reduce(
    (sum, msg) => sum + estimateTokens(msg.content || "") + 6,
    0
  );
};

const requestCompletionWithUsage = async ({
  question,
  context = "",
  conversationHistory = [],
  summary = "",
  includeTitle = false,
  hasRetrievedDocs = Boolean(context && context.trim()),
}) => {
  const groq = getGroqClient();
  const messages = buildCompletionMessages({
    question,
    context,
    conversationHistory,
    summary,
    includeTitle,
    hasRetrievedDocs,
  });

  const completion = await groq.chat.completions.create({
    model: ragContextConfig.modelName,
    messages,
    temperature: 0.2,
    max_completion_tokens: ragContextConfig.maxCompletionTokens,
  });

  const content = completion.choices?.[0]?.message?.content;

  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Groq returned an empty response");
  }

  const usage = normalizeUsageMetrics({
    providerUsage: completion.usage || completion.x_groq?.usage || null,
    estimatedPromptTokens: estimateMessagesPromptTokens(messages),
    estimatedCompletionTokens: estimateTokens(content),
  });

  return { content, usage };
};

export const generateAnswerWithTitle = async (params) => {
  const { content, usage } = await requestCompletionWithUsage({
    ...params,
    includeTitle: true,
  });

  const parsed = extractTitleAndAnswer(content);
  return {
    ...parsed,
    usage,
  };
};

export const generateAnswerWithUsage = async (params) => {
  const { content, usage } = await requestCompletionWithUsage({
    ...params,
    includeTitle: false,
  });

  return {
    answer: content,
    usage,
  };
};

export const streamAnswer = async ({
  question,
  context = "",
  conversationHistory = [],
  summary = "",
  includeTitle = false,
  hasRetrievedDocs = Boolean(context && context.trim()),
  signal,
  onToken,
}) => {
  const groq = getGroqClient();
  const messages = buildCompletionMessages({
    question,
    context,
    conversationHistory,
    summary,
    includeTitle,
    hasRetrievedDocs,
  });

  const stream = await groq.chat.completions.create(
    {
      model: ragContextConfig.modelName,
      messages,
      temperature: 0.2,
      max_completion_tokens: ragContextConfig.maxCompletionTokens,
      stream: true,
    },
    signal ? { signal } : undefined
  );

  let fullRaw = "";
  let providerUsage = null;
  let headerResolved = !includeTitle;
  let titleBuffer = "";
  let parsedTitle = null;
  let emittedAnswer = "";

  const emitAnswerDelta = (delta) => {
    if (!delta) return;
    emittedAnswer += delta;
    if (typeof onToken === "function") {
      onToken(delta);
    }
  };

  for await (const chunk of stream) {
    if (signal?.aborted) {
      break;
    }

    if (chunk.x_groq?.error) {
      throw new Error(chunk.x_groq.error);
    }

    const chunkUsage = chunk.x_groq?.usage || chunk.usage;
    if (chunkUsage) {
      providerUsage = chunkUsage;
    }

    const delta = chunk.choices?.[0]?.delta?.content || "";
    if (!delta) {
      continue;
    }

    fullRaw += delta;

    if (headerResolved) {
      emitAnswerDelta(delta);
      continue;
    }

    titleBuffer += delta;
    const trimmedStart = titleBuffer.trimStart();

    if (
      trimmedStart.length >= 6 &&
      !/^title:/i.test(trimmedStart)
    ) {
      headerResolved = true;
      emitAnswerDelta(titleBuffer);
      titleBuffer = "";
      continue;
    }

    const headerMatch = titleBuffer.match(
      /^\s*TITLE:\s*(.+?)(?:\r?\n\s*\r?\n|\r?\n)([\s\S]*)$/i
    );

    if (headerMatch) {
      const remainder = headerMatch[2].replace(/^---\s*\r?\n/, "");
      // Wait until separator line or first real character if only "---" arrived
      if (/^---?\s*$/.test(remainder.trim()) && titleBuffer.length < 160) {
        continue;
      }
      headerResolved = true;
      parsedTitle = sanitizeChatTitle(headerMatch[1]) || null;
      const cleanStart = remainder.replace(/^\s*\r?\n/, "");
      emitAnswerDelta(cleanStart);
      titleBuffer = "";
    }
  }

  if (!headerResolved && titleBuffer) {
    const parsed = extractTitleAndAnswer(titleBuffer);
    parsedTitle = parsed.title;
    emitAnswerDelta(parsed.answer);
  }

  const finalAnswer = emittedAnswer.trim();

  if (!finalAnswer && !signal?.aborted) {
    throw new Error("Groq returned an empty response");
  }

  const usage = normalizeUsageMetrics({
    providerUsage,
    estimatedPromptTokens: estimateMessagesPromptTokens(messages),
    estimatedCompletionTokens: estimateTokens(fullRaw || finalAnswer),
  });

  return {
    answer: finalAnswer,
    title: parsedTitle,
    usage,
  };
};

export const summarizeConversationWithUsage = async ({
  existingSummary = "",
  messagesToSummarize = [],
}) => {
  const normalizedMessages = normalizeConversationHistory(messagesToSummarize);

  if (!normalizedMessages.length) {
    throw new Error("No messages provided to summarize");
  }

  const groq = getGroqClient();

  const transcript = normalizedMessages
    .map((msg) => `${msg.role === "user" ? "User" : "Assistant"}: ${msg.content}`)
    .join("\n\n");

  const boundedTranscript = truncateToTokenBudget(
    transcript,
    ragContextConfig.summaryInputTokenBudget
  );

  const existingBlock =
    typeof existingSummary === "string" && existingSummary.trim()
      ? `Existing conversation summary:\n${truncateToTokenBudget(
          existingSummary.trim(),
          ragContextConfig.summaryTokenBudget
        )}\n\n`
      : "";

  const messages = [
    {
      role: "system",
      content: `You maintain a concise rolling summary of a technical conversation.
Merge the existing summary (if any) with the newly archived messages into one updated summary.
Preserve:
- Key facts, definitions, and technical decisions
- Exact names of technologies, files, APIs, and entities
- User requirements, preferences, and unresolved questions
Be concise and factual. Do not invent information or add commentary.`,
    },
    {
      role: "user",
      content: `${existingBlock}Additional older messages to fold into the summary:\n${boundedTranscript}`,
    },
  ];

  const completion = await groq.chat.completions.create({
    model: ragContextConfig.modelName,
    messages,
    temperature: 0.1,
    max_completion_tokens: ragContextConfig.summaryMaxTokens,
  });

  const summary = completion.choices?.[0]?.message?.content?.trim();

  if (!summary) {
    throw new Error("Groq returned an empty conversation summary");
  }

  const boundedSummary = truncateToTokenBudget(
    summary,
    ragContextConfig.summaryTokenBudget
  );

  const usage = normalizeUsageMetrics({
    providerUsage: completion.usage || completion.x_groq?.usage || null,
    estimatedPromptTokens: estimateMessagesPromptTokens(messages),
    estimatedCompletionTokens: estimateTokens(boundedSummary),
  });

  return {
    summary: boundedSummary,
    usage,
  };
};

export const summarizeConversation = async (params) => {
  const { summary } = await summarizeConversationWithUsage(params);
  return summary;
};

const generateAnswer = async (params) => {
  const { answer } = await generateAnswerWithUsage(params);
  return answer;
};

export default generateAnswer;
