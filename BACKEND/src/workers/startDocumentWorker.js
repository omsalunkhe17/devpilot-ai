import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import redisClient, { connectRedis } from "../config/redis.js";

let documentWorker;
let chatSummaryWorker;
let reconciliationLoop;

const sendIpcMessage = (payload) => {
    if (typeof process.send !== "function" || process.connected === false) {
        return;
    }
    try {
        process.send(payload);
    } catch {
        // Parent IPC channel may already be closing
    }
};

/**
 * Verifies both BullMQ workers expose waitUntilReady() and awaits both.
 * Throws a descriptive startup error if either method is missing or fails.
 */
export const waitForBullWorkersReady = async (
    docWorker,
    summaryWorker
) => {
    if (typeof docWorker?.waitUntilReady !== "function") {
        throw new Error(
            "Document indexing worker is missing required waitUntilReady() method"
        );
    }

    if (typeof summaryWorker?.waitUntilReady !== "function") {
        throw new Error(
            "Chat summarization worker is missing required waitUntilReady() method"
        );
    }

    await Promise.all([
        docWorker.waitUntilReady(),
        summaryWorker.waitUntilReady()
    ]);
};

export const initializeWorker = async ({
    connectMongo = () => mongoose.connect(process.env.MONGODB_URI),
    connectRedisClient = connectRedis,
    redis = redisClient,
    loadModules = () =>
        Promise.all([
            import("./document.worker.js"),
            import("./chatSummary.worker.js"),
            import("../services/vectorCleanupReconciliation.service.js")
        ]),
    sendIpc = sendIpcMessage,
    logger = console
} = {}) => {
    await connectMongo();
    logger.log("Worker MongoDB connected");

    await connectRedisClient();

    if (!redis.isReady) {
        throw new Error("Worker Redis client is not ready");
    }

    logger.log("Worker Redis connected");

    // Start consuming jobs only after database connections are ready
    const [docWorkerModule, summaryWorkerModule, reconcileModule] =
        await loadModules();

    const docWorker = docWorkerModule?.default;
    const summaryWorker = summaryWorkerModule?.default;

    // Both BullMQ workers must confirm readiness before reconciliation or IPC ready
    await waitForBullWorkersReady(docWorker, summaryWorker);

    const loop = reconcileModule.startReconciliationLoop();

    logger.log(
        "Document indexing, chat summarization, and reconciliation workers are ready"
    );

    sendIpc({ type: "worker:ready" });

    return {
        documentWorker: docWorker,
        chatSummaryWorker: summaryWorker,
        reconciliationLoop: loop
    };
};

const startWorker = async () => {
    try {
        const started = await initializeWorker();
        documentWorker = started.documentWorker;
        chatSummaryWorker = started.chatSummaryWorker;
        reconciliationLoop = started.reconciliationLoop;
    } catch (error) {
        const message = error?.message || "Unknown worker startup error";
        console.error("Worker startup failed:", message);
        sendIpcMessage({ type: "worker:error", message });
        process.exit(1);
    }
};

let isShuttingDown = false;

const shutdown = async (signal) => {
    if (isShuttingDown) {
        return;
    }
    isShuttingDown = true;
    console.log(`${signal} received. Shutting down worker...`);

    let exitCode = 0;

    try {
        if (reconciliationLoop) {
            await reconciliationLoop.stop();
        }
    } catch (error) {
        exitCode = 1;
        console.error("Reconciliation loop shutdown error:", error.message);
    }

    try {
        if (documentWorker) {
            await documentWorker.close();
        }
    } catch (error) {
        exitCode = 1;
        console.error("Document worker close error:", error.message);
    }

    try {
        if (chatSummaryWorker) {
            await chatSummaryWorker.close();
        }
    } catch (error) {
        exitCode = 1;
        console.error("Chat summary worker close error:", error.message);
    }

    try {
        if (redisClient.isOpen) {
            await redisClient.quit();
        }
    } catch (error) {
        exitCode = 1;
        console.error("Worker Redis disconnect error:", error.message);
    }

    try {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }
    } catch (error) {
        exitCode = 1;
        console.error("Worker MongoDB disconnect error:", error.message);
    }

    process.exit(exitCode);
};

const isDirectExecution =
    Boolean(process.argv[1]) &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));

    startWorker();
}
