import Groq from "groq-sdk";
import { extractTitleAndAnswer } from "../utils/chatTitle.js";

const requestCompletion = async ({ question, context, includeTitle = false }) => {
  if (!question || !question.trim()) {
    throw new Error("Question is required");
  }

  if (!context || !context.trim()) {
    throw new Error("Context is required");
  }

  const apiKey = process.env.GROQ_API_KEY;

  if (!apiKey) {
    throw new Error("GROQ_API_KEY is missing from .env");
  }

  const groq = new Groq({ apiKey });

  const titleInstruction = includeTitle
    ? `
On the very first line of your response, output:
TITLE: <concise 3-7 word conversation title summarizing the user's question>
Then leave one blank line and write your answer.`
    : "";

  const completion = await groq.chat.completions.create({
    model: "openai/gpt-oss-120b",
    messages: [
      {
        role: "system",
        content: `You are DevPilot AI, a document-based assistant.
Answer the user's question using only the supplied context.
If the context does not contain the answer, clearly say that
the uploaded documents do not provide enough information.
Do not invent facts.${titleInstruction}`,
      },
      {
        role: "user",
        content: `Context:
${context}

Question:
${question}`,
      },
    ],
    temperature: 0.2,
    max_completion_tokens: 1024,
  });

  return completion.choices[0]?.message?.content || "";
};

export const generateAnswerWithTitle = async ({ question, context }) => {
  const rawContent = await requestCompletion({
    question,
    context,
    includeTitle: true,
  });

  return extractTitleAndAnswer(rawContent);
};

const generateAnswer = async ({ question, context }) => {
  return requestCompletion({
    question,
    context,
    includeTitle: false,
  });
};

export default generateAnswer;
