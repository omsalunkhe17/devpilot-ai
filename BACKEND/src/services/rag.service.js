import retrieveRelevantChunks from "./retrieval.service.js";
import {
    generateAnswerWithTitle,
    generateAnswerWithUsage,
    streamAnswer
} from "./groq.service.js";
import Document from "../models/document.model.js";
import ragContextConfig from "../config/ragContext.config.js";
import { buildFallbackChatTitle } from "../utils/chatTitle.js";
import { getContextualSuggestions } from "../utils/suggestions.js";
import {
    fitDocumentChunksToBudget,
    fitMessagesToBudget,
    truncateToTokenBudget
} from "../utils/tokenBudget.js";

const buildRetrievalQuery = (question, conversationHistory = []) => {
    const cleanQuestion = question.trim();

    if (!conversationHistory.length) {
        return cleanQuestion;
    }

    const recentUserMessages = conversationHistory
        .filter((msg) => msg.role === "user" && msg.content)
        .slice(-2);

    const recentAssistant = [...conversationHistory]
        .reverse()
        .find((msg) => msg.role === "assistant" && msg.content);

    const topicHints = [
        ...recentUserMessages.map((msg) => msg.content.slice(0, 140)),
        recentAssistant ? recentAssistant.content.slice(0, 180) : ""
    ]
        .filter(Boolean)
        .join(" | ");

    if (!topicHints) {
        return cleanQuestion;
    }

    return `${cleanQuestion}\nConversation context: ${topicHints}`.slice(0, 800);
};

const buildSnippet = (text = "") => {
    const cleaned = String(text).replace(/\s+/g, " ").trim();
    if (cleaned.length <= 320) {
        return cleaned;
    }
    return `${cleaned.slice(0, 317).trimEnd()}...`;
};

const prepareRagContext = async ({
    question,
    workspaceId,
    conversationHistory = [],
    summary = ""
}) => {
    const boundedQuestion = truncateToTokenBudget(
        question.trim(),
        ragContextConfig.questionTokenBudget
    );

    const boundedSummary =
        typeof summary === "string" && summary.trim()
            ? truncateToTokenBudget(
                  summary.trim(),
                  ragContextConfig.summaryTokenBudget
              )
            : "";

    const boundedHistory = fitMessagesToBudget(
        conversationHistory,
        ragContextConfig.historyTokenBudget,
        ragContextConfig.recentMessageLimit
    );

    const retrievalQuery = buildRetrievalQuery(boundedQuestion, boundedHistory);

    const relevantChunks = await retrieveRelevantChunks({
        question: retrievalQuery,
        workspaceId,
        topK: ragContextConfig.retrievalTopK
    });

    const hasConversationContext =
        Boolean(boundedSummary) || boundedHistory.length > 0;

    if (!relevantChunks.length) {
        return {
            boundedQuestion,
            boundedSummary,
            boundedHistory,
            hasConversationContext,
            hasRetrievedDocs: false,
            context: "",
            sources: []
        };
    }

    const documentIds = [
        ...new Set(relevantChunks.map((chunk) => String(chunk.documentId)))
    ];

    // Fetch existing documents strictly within this workspace (excludes deleted documents)
    const existingDocuments = await Document.find({
        _id: { $in: documentIds },
        workspace: workspaceId
    }).select("_id name");

    const documentNameMap = new Map(
        existingDocuments.map((doc) => [String(doc._id), doc.name])
    );

    // Filter out chunks belonging to deleted documents
    const activeChunks = relevantChunks.filter((chunk) =>
        documentNameMap.has(String(chunk.documentId))
    );

    if (!activeChunks.length) {
        return {
            boundedQuestion,
            boundedSummary,
            boundedHistory,
            hasConversationContext,
            hasRetrievedDocs: false,
            context: "",
            sources: []
        };
    }

    const formattedEntries = activeChunks.map((chunk, index) => ({
        sourceNumber: index + 1,
        documentId: chunk.documentId,
        documentName: documentNameMap.get(String(chunk.documentId)),
        chunkIndex: chunk.chunkIndex,
        pageNumber: Number.isInteger(chunk.pageNumber)
            ? chunk.pageNumber
            : null,
        score: chunk.score,
        text: chunk.text
    }));

    const budgetedEntries = fitDocumentChunksToBudget(
        formattedEntries,
        ragContextConfig.documentContextTokenBudget
    );

    const context = budgetedEntries
        .map((entry) =>
            JSON.stringify({
                source: `Source ${entry.sourceNumber}`,
                documentName: entry.documentName,
                ...(entry.pageNumber ? { pageNumber: entry.pageNumber } : {}),
                chunkIndex: entry.chunkIndex,
                text: entry.text
            })
        )
        .join("\n");

    const sources = budgetedEntries.map((entry) => ({
        sourceNumber: entry.sourceNumber,
        documentId: entry.documentId,
        documentName: entry.documentName,
        chunkIndex: entry.chunkIndex,
        pageNumber: entry.pageNumber,
        score: entry.score,
        snippet: buildSnippet(entry.text)
    }));

    return {
        boundedQuestion,
        boundedSummary,
        boundedHistory,
        hasConversationContext,
        hasRetrievedDocs: true,
        context,
        sources
    };
};

const generateRAGAnswer = async ({
    question,
    workspaceId,
    conversationHistory = [],
    summary = "",
    includeTitle = false
}) => {
    const prepared = await prepareRagContext({
        question,
        workspaceId,
        conversationHistory,
        summary
    });

    if (!prepared.hasRetrievedDocs && !prepared.hasConversationContext) {
        const answer =
            "I couldn't find relevant information in the uploaded documents.";
        return {
            answer,
            sources: [],
            generatedTitle: includeTitle
                ? buildFallbackChatTitle(prepared.boundedQuestion)
                : null,
            suggestions: getContextualSuggestions({
                question: prepared.boundedQuestion,
                answer,
                sources: []
            }),
            usage: null
        };
    }

    let answer;
    let generatedTitle = null;
    let usage = null;

    if (includeTitle) {
        const result = await generateAnswerWithTitle({
            question: prepared.boundedQuestion,
            context: prepared.context,
            conversationHistory: prepared.boundedHistory,
            summary: prepared.boundedSummary,
            hasRetrievedDocs: prepared.hasRetrievedDocs
        });
        answer = result.answer;
        generatedTitle =
            result.title || buildFallbackChatTitle(prepared.boundedQuestion);
        usage = result.usage;
    } else {
        const result = await generateAnswerWithUsage({
            question: prepared.boundedQuestion,
            context: prepared.context,
            conversationHistory: prepared.boundedHistory,
            summary: prepared.boundedSummary,
            hasRetrievedDocs: prepared.hasRetrievedDocs
        });
        answer = result.answer;
        usage = result.usage;
    }

    return {
        answer,
        generatedTitle,
        sources: prepared.sources,
        suggestions: getContextualSuggestions({
            question: prepared.boundedQuestion,
            answer,
            sources: prepared.sources
        }),
        usage
    };
};

export const streamRAGAnswer = async ({
    question,
    workspaceId,
    conversationHistory = [],
    summary = "",
    includeTitle = false,
    signal,
    onToken,
    onStage
}) => {
    if (typeof onStage === "function") {
        onStage("retrieving");
    }

    const prepared = await prepareRagContext({
        question,
        workspaceId,
        conversationHistory,
        summary
    });

    if (!prepared.hasRetrievedDocs && !prepared.hasConversationContext) {
        const answer =
            "I couldn't find relevant information in the uploaded documents.";

        if (typeof onToken === "function") {
            onToken(answer);
        }

        return {
            answer,
            sources: [],
            generatedTitle: includeTitle
                ? buildFallbackChatTitle(prepared.boundedQuestion)
                : null,
            suggestions: getContextualSuggestions({
                question: prepared.boundedQuestion,
                answer,
                sources: []
            }),
            usage: null
        };
    }

    if (typeof onStage === "function") {
        onStage("generating");
    }

    const streamed = await streamAnswer({
        question: prepared.boundedQuestion,
        context: prepared.context,
        conversationHistory: prepared.boundedHistory,
        summary: prepared.boundedSummary,
        includeTitle,
        hasRetrievedDocs: prepared.hasRetrievedDocs,
        signal,
        onToken
    });

    return {
        answer: streamed.answer,
        generatedTitle: includeTitle
            ? streamed.title || buildFallbackChatTitle(prepared.boundedQuestion)
            : null,
        sources: prepared.sources,
        suggestions: getContextualSuggestions({
            question: prepared.boundedQuestion,
            answer: streamed.answer,
            sources: prepared.sources
        }),
        usage: streamed.usage
    };
};

export default generateRAGAnswer;
