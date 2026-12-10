import knowledgeIndex from "./pinecone.service.js";

const deleteDocumentVectors = async (documentId) => {
    if (!documentId) {
        throw new Error("Document ID is required");
    }

    const prefix = `${String(documentId)}-chunk-`;

    let paginationToken;

    do {
        const response = await knowledgeIndex.listPaginated({
            prefix,
            paginationToken
        });

        const ids = response.vectors?.map((vector) => vector.id) || [];

        if (ids.length > 0) {
            await knowledgeIndex.deleteMany({
                ids
            });
        }

        paginationToken = response.pagination?.next;
    } while (paginationToken);
};

export default deleteDocumentVectors;