import "dotenv/config";
import mongoose from "mongoose";
import redisClient, { connectRedis } from "../config/redis.js";

let documentWorker;
let chatSummaryWorker;
let reconciliationLoop;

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
        const [docWorkerModule, summaryWorkerModule, reconcileModule] =
            await Promise.all([
                import("./document.worker.js"),
                import("./chatSummary.worker.js"),
                import("../services/vectorCleanupReconciliation.service.js")
            ]);

        documentWorker = docWorkerModule.default;
        chatSummaryWorker = summaryWorkerModule.default;
        reconciliationLoop = reconcileModule.startReconciliationLoop();

        console.log(
            "Document indexing, chat summarization, and reconciliation workers are ready"
        );
    } catch (error) {
        console.error("Worker startup failed:", error.message);
        process.exit(1);
    }
};

const shutdown = async (signal) => {
    console.log(`${signal} received. Shutting down worker...`);

    if (reconciliationLoop) {
        await reconciliationLoop.stop();
    }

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