import generateEmbedding from "./embedding.service.js";
import knowledgeIndex from "./pinecone.service.js";

const retrieveRelevantChunks = async ({ question, workspaceId, topK = 3 }) => {
  if (!question || !question.trim()) {
    throw new Error("Question is required");
  }

  if (!workspaceId) {
    throw new Error("Workspace ID is required");
  }

  // Convert the user's question into a vector
  const queryEmbedding = await generateEmbedding(question);

  // Search Pinecone for similar vectors
  const searchResults = await knowledgeIndex.query({
    vector: queryEmbedding,
    topK,
    filter: {
      workspaceId: { $eq: String(workspaceId) },
    },
    includeMetadata: true,
  });

  // Extract the relevant chunks
  const relevantChunks = (searchResults.matches || []).map((match) => ({
    score: match.score,
    documentId: match.metadata?.documentId,
    chunkIndex: match.metadata?.chunkIndex,
    text: match.metadata?.text,
  }));

  return relevantChunks;
};

export default retrieveRelevantChunks;
