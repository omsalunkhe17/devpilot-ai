import { Queue } from "bullmq";

let documentQueue = null;

export const getDocumentQueue = () => {
    if (!documentQueue) {
        documentQueue = new Queue("document-indexing", {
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

        documentQueue.on("error", (error) => {
            console.error("BullMQ document queue error:", error.message);
        });
    }

    return documentQueue;
};

export const enqueueDocumentIndexing = async (documentId, workspaceId = null) => {
    const queue = getDocumentQueue();
    const id = String(documentId);
    const jobId = `index-${id}`;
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
            // Avoid enqueueing duplicate jobs when already waiting, active, or delayed
            return existingJob;
        }
    }

    return queue.add(
        "embed-document",
        {
            documentId: id,
            ...(workspaceId ? { workspaceId: String(workspaceId) } : {})
        },
        {
            jobId
        }
    );
};

export default getDocumentQueue;
