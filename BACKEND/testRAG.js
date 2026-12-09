
import dotenv from "dotenv";
dotenv.config();

const { default: generateRAGAnswer } = await import(
    "./src/services/rag.service.js"
);

const testRAG = async () => {
    try {
        const result = await generateRAGAnswer({
            question: "What does the useEffect hook do?",
            workspaceId: "6ac9081988756d8de474de10"
        });

        console.log("\nGenerated Answer:\n");
        console.log(result.answer);

        console.log("\nSources:\n");
        console.log(result.sources);
    } catch (error) {
        console.error("RAG test failed:", error.message);
    }
};

testRAG();
