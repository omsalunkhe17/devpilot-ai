
import knowledgeIndex from "./pinecone.service.js";

const UPSERT_BATCH_SIZE = 100;

const storeDocumentChunks = async ({
    documentId,
    workspaceId,
    documentName,
    chunks
}) => {
    if (!documentId || !workspaceId) {
        throw new Error("Document ID and workspace ID are required");
    }

    if (!chunks || chunks.length === 0) {
        throw new Error("No chunks provided to store");
    }

    const records = chunks.map((chunk) => ({
        id: `${documentId}-chunk-${chunk.chunkIndex}`,
        values: chunk.embedding,
        metadata: {
            documentId: String(documentId),
            workspaceId: String(workspaceId),
            ...(documentName ? { documentName: String(documentName) } : {}),
            chunkIndex: chunk.chunkIndex,
            ...(Number.isInteger(chunk.pageNumber)
                ? { pageNumber: chunk.pageNumber }
                : {}),
            text: chunk.text
        }
    }));

    for (let i = 0; i < records.length; i += UPSERT_BATCH_SIZE) {
        await knowledgeIndex.upsert({
            records: records.slice(i, i + UPSERT_BATCH_SIZE)
        });
    }

    return {
        storedCount: records.length
    };
};

export default storeDocumentChunks;
