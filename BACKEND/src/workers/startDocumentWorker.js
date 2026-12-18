import "dotenv/config";
import mongoose from "mongoose";
import redisClient, { connectRedis } from "../config/redis.js";

let documentWorker;
let chatSummaryWorker;

const startWorker = async () => {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log("Worker MongoDB connected");

        await connectRedis();

        if (!redisClient.isReady) {
            throw new Error("Worker Redis client is not ready");
        }

        console.log("Worker Redis connected");

        // Start consuming jobs only after database connections are ready
        const [docWorkerModule, summaryWorkerModule] = await Promise.all([
            import("./document.worker.js"),
            import("./chatSummary.worker.js")
        ]);

        documentWorker = docWorkerModule.default;
        chatSummaryWorker = summaryWorkerModule.default;

        console.log("Document indexing and chat summarization workers are ready");
    } catch (error) {
        console.error("Worker startup failed:", error.message);
        process.exit(1);
    }
};

const shutdown = async (signal) => {
    console.log(`${signal} received. Shutting down worker...`);

    if (documentWorker) {
        await documentWorker.close();
    }

    if (chatSummaryWorker) {
        await chatSummaryWorker.close();
    }

    if (redisClient.isOpen) {
        await redisClient.quit();
    }

    await mongoose.disconnect();
    process.exit(0);
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

startWorker();