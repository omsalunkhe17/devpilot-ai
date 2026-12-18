
import retrieveRelevantChunks from "./retrieval.service.js";
import generateAnswer, { generateAnswerWithTitle } from "./groq.service.js";
import Document from "../models/document.model.js";
import ragContextConfig from "../config/ragContext.config.js";
import { buildFallbackChatTitle } from "../utils/chatTitle.js";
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

const generateRAGAnswer = async ({
    question,
    workspaceId,
    conversationHistory = [],
    summary = "",
    includeTitle = false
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
        if (!hasConversationContext) {
            return {
                answer: "I couldn't find relevant information in the uploaded documents.",
                sources: [],
                generatedTitle: includeTitle
                    ? buildFallbackChatTitle(boundedQuestion)
                    : null
            };
        }

        let answer;
        let generatedTitle = null;

        if (includeTitle) {
            const result = await generateAnswerWithTitle({
                question: boundedQuestion,
                context: "",
                conversationHistory: boundedHistory,
                summary: boundedSummary,
                hasRetrievedDocs: false
            });
            answer = result.answer;
            generatedTitle =
                result.title || buildFallbackChatTitle(boundedQuestion);
        } else {
            answer = await generateAnswer({
                question: boundedQuestion,
                context: "",
                conversationHistory: boundedHistory,
                summary: boundedSummary,
                hasRetrievedDocs: false
            });
        }

        return {
            answer,
            generatedTitle,
            sources: []
        };
    }

    // Collect unique document IDs from retrieved chunks
    const documentIds = [
        ...new Set(relevantChunks.map((chunk) => String(chunk.documentId)))
    ];

    // Fetch document names from MongoDB strictly within the workspace
    const documents = await Document.find({
        _id: { $in: documentIds },
        workspace: workspaceId
    }).select("_id name");

    const documentNameMap = new Map(
        documents.map((document) => [String(document._id), document.name])
    );

    const formattedEntries = relevantChunks.map((chunk, index) => ({
        sourceNumber: index + 1,
        documentId: chunk.documentId,
        documentName:
            documentNameMap.get(String(chunk.documentId)) ||
            "Unknown document",
        chunkIndex: chunk.chunkIndex,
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
                chunkIndex: entry.chunkIndex,
                text: entry.text
            })
        )
        .join("\n");

    let answer;
    let generatedTitle = null;

    if (includeTitle) {
        const result = await generateAnswerWithTitle({
            question: boundedQuestion,
            context,
            conversationHistory: boundedHistory,
            summary: boundedSummary,
            hasRetrievedDocs: true
        });
        answer = result.answer;
        generatedTitle =
            result.title || buildFallbackChatTitle(boundedQuestion);
    } else {
        answer = await generateAnswer({
            question: boundedQuestion,
            context,
            conversationHistory: boundedHistory,
            summary: boundedSummary,
            hasRetrievedDocs: true
        });
    }

    return {
        answer,
        generatedTitle,
        sources: budgetedEntries.map((entry) => ({
            sourceNumber: entry.sourceNumber,
            documentId: entry.documentId,
            documentName: entry.documentName,
            chunkIndex: entry.chunkIndex,
            score: entry.score
        }))
    };
};

export default generateRAGAnswer;
