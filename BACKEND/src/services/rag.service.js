
import retrieveRelevantChunks from "./retrieval.service.js";
import generateAnswer, { generateAnswerWithTitle } from "./groq.service.js";
import Document from "../models/document.model.js";
import { buildFallbackChatTitle } from "../utils/chatTitle.js";

const generateRAGAnswer = async ({
    question,
    workspaceId,
    includeTitle = false
}) => {
    const relevantChunks = await retrieveRelevantChunks({
        question,
        workspaceId,
        topK: 3
    });

    if (!relevantChunks.length) {
        return {
            answer: "I couldn't find relevant information in the uploaded documents.",
            sources: [],
            generatedTitle: includeTitle
                ? buildFallbackChatTitle(question)
                : null
        };
    }

    // Collect unique document IDs from retrieved chunks
    const documentIds = [
        ...new Set(relevantChunks.map(chunk => String(chunk.documentId)))
    ];

    // Fetch document names from MongoDB
    const documents = await Document.find({
        _id: { $in: documentIds },
        workspace: workspaceId
    }).select("_id name");

    const documentNameMap = new Map(
        documents.map(document => [
            String(document._id),
            document.name
        ])
    );

    const context = relevantChunks
        .map((chunk, index) => {
            return JSON.stringify({
                source: `Source ${index + 1}`,
                documentName:
                    documentNameMap.get(String(chunk.documentId)) ||
                    "Unknown document",
                chunkIndex: chunk.chunkIndex,
                text: chunk.text
            });
        })
        .join("\n");

    let answer;
    let generatedTitle = null;

    if (includeTitle) {
        const result = await generateAnswerWithTitle({
            question,
            context
        });
        answer = result.answer;
        generatedTitle = result.title || buildFallbackChatTitle(question);
    } else {
        answer = await generateAnswer({
            question,
            context
        });
    }

    return {
        answer,
        generatedTitle,
        sources: relevantChunks.map((chunk, index) => ({
            sourceNumber: index + 1,
            documentId: chunk.documentId,
            documentName:
                documentNameMap.get(String(chunk.documentId)) ||
                "Unknown document",
            chunkIndex: chunk.chunkIndex,
            score: chunk.score
        }))
    };
};

export default generateRAGAnswer;
