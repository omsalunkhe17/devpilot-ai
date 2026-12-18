import { Queue } from "bullmq";

let chatSummaryQueue = null;

export const getChatSummaryQueue = () => {
    if (!chatSummaryQueue) {
        chatSummaryQueue = new Queue("chat-summarization", {
            connection: {
                host: process.env.REDIS_HOST,
                port: Number(process.env.REDIS_PORT) || 6379,
                username: process.env.REDIS_USERNAME || "default",
                password: process.env.REDIS_PASSWORD,
                tls: process.env.REDIS_TLS === "true" ? {} : undefined
            },
            defaultJobOptions: {
                attempts: 3,
                backoff: {
                    type: "exponential",
                    delay: 5000
                },
                removeOnComplete: 100,
                removeOnFail: 500
            }
        });

        chatSummaryQueue.on("error", (error) => {
            console.error("BullMQ chat summary queue error:", error.message);
        });
    }

    return chatSummaryQueue;
};

export const enqueueChatSummary = async (chatId) => {
    const queue = getChatSummaryQueue();
    const id = String(chatId);
    const jobId = `summarize-${id}`;
    const existingJob = await queue.getJob(jobId);

    if (existingJob) {
        const state = await existingJob.getState();

        if (state === "failed") {
            await existingJob.retry("failed", {
                resetAttemptsMade: true,
                resetAttemptsStarted: true
            });
            return existingJob;
        }

        if (state === "completed") {
            await existingJob.remove();
        } else {
            // Job already queued or running; avoid creating duplicate jobs
            return existingJob;
        }
    }

    return queue.add(
        "summarize-chat",
        {
            chatId: id
        },
        {
            jobId
        }
    );
};
