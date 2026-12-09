
import dotenv from "dotenv";
dotenv.config();

// Import after dotenv loads environment variables
const { default: retrieveRelevantChunks } = await import(
    "./src/services/retrieval.service.js"
);

const testRetrieval = async () => {
    try {
        const results = await retrieveRelevantChunks({
            question: "What does the useEffect hook do?",
            workspaceId: "6ac9081988756d8de474de10",
            topK: 3
        });

        console.log("\nRetrieved chunks:");

        results.forEach((chunk, index) => {
            console.log(`\nResult ${index + 1}`);
            console.log("Score:", chunk.score);
            console.log("Document ID:", chunk.documentId);
            console.log("Chunk Index:", chunk.chunkIndex);
            console.log("Text:", chunk.text?.slice(0, 300));
        });
    } catch (error) {
        console.error("Retrieval test failed:", error.message);
    }
};

testRetrieval();
