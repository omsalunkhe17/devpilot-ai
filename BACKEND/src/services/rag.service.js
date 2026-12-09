
import retrieveRelevantChunks from "./retrieval.service.js";
import generateAnswer from "./groq.service.js";

const generateRAGAnswer = async ({
    question,
    workspaceId
}) => {
    // Step 1: Retrieve relevant document chunks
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

    // Step 2: Combine retrieved chunks into context
    const context = relevantChunks
        .map((chunk, index) => {
            return `Source ${index + 1}:\n${chunk.text}`;
        })
        .join("\n\n");

    // Step 3: Generate an answer using Groq
    const answer = await generateAnswer({
        question,
        context
    });

    // Step 4: Return answer and source references
    return {
        answer,
        sources: relevantChunks.map((chunk) => ({
            documentId: chunk.documentId,
            chunkIndex: chunk.chunkIndex,
            score: chunk.score
        }))
    };
};

export default generateRAGAnswer;
