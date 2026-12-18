
import generateEmbedding from "./embedding.service.js";
import knowledgeIndex from "./pinecone.service.js";

const retrieveRelevantChunks = async ({
    question,
    workspaceId,
    topK = 3
}) => {
    if (!question || !question.trim()) {
        throw new Error("Question is required");
    }

    if (!workspaceId) {
        throw new Error("Workspace ID is required");
    }

    // Keep retrieval count within a reasonable range.
    const resultLimit = Math.min(
        Math.max(Number.parseInt(topK, 10) || 3, 1),
        8
    );

    // Generate query embedding.
    const queryEmbedding = await generateEmbedding(question);

    // Search only within the current workspace.
    const searchResults = await knowledgeIndex.query({
        vector: queryEmbedding,
        topK: resultLimit,
        filter: {
            workspaceId: {
                $eq: String(workspaceId)
            }
        },
        includeMetadata: true
    });

    // Extract and validate retrieved chunks.
    const relevantChunks = (searchResults.matches || [])
        .filter((match) => {
            const metadata = match.metadata;

            return (
                metadata &&
                typeof metadata.text === "string" &&
                metadata.text.trim().length > 0 &&
                metadata.documentId
            );
        })
        .map((match) => ({
            score: match.score,
            documentId: match.metadata.documentId,
            documentName:
                typeof match.metadata.documentName === "string"
                    ? match.metadata.documentName
                    : null,
            chunkIndex: match.metadata.chunkIndex,
            pageNumber: Number.isInteger(match.metadata.pageNumber)
                ? match.metadata.pageNumber
                : null,
            text: match.metadata.text.trim()
        }));

    return relevantChunks;
};

export default retrieveRelevantChunks;
