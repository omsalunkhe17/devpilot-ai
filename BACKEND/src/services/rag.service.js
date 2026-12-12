
import retrieveRelevantChunks from "./retrieval.service.js";
import generateAnswer from "./groq.service.js";
import Document from "../models/document.model.js";

const generateRAGAnswer = async ({ question, workspaceId }) => {
    const relevantChunks = await retrieveRelevantChunks({
        question,
        workspaceId,
        topK: 3
    });

    if (!relevantChunks.length) {
        return {
            answer: "I couldn't find relevant information in the uploaded documents.",
            sources: []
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

    const answer = await generateAnswer({
        question,
        context
    });

    return {
        answer,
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
