import "dotenv/config";
import { Worker } from "bullmq";
import { processChatSummaryJob } from "../services/chatSummary.service.js";

const worker = new Worker(
    "chat-summarization",
    async (job) => {
        const { chatId } = job.data || {};

        if (!chatId) {
            throw new Error("chatId is required for summarization");
        }

        return processChatSummaryJob(chatId);
    },
    {
        connection: {
            host: process.env.REDIS_HOST,
            port: Number(process.env.REDIS_PORT),
            username: process.env.REDIS_USERNAME || "default",
            password: process.env.REDIS_PASSWORD,
            tls: process.env.REDIS_TLS === "true" ? {} : undefined
        }
    }
);

worker.on("completed", (job, result) => {
    console.log(`Chat summarization completed: ${job.id}`, result);
});

worker.on("failed", (job, error) => {
    console.error(
        `Chat summarization failed (attempt ${job?.attemptsMade ?? 0}): ${job?.id}`,
        error.message
    );
});

worker.on("error", (error) => {
    console.error("BullMQ chat summary worker error:", error.message);
});

console.log("Chat summarization worker started");

export default worker;
