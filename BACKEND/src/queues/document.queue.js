
import { Queue } from "bullmq";

const documentQueue = new Queue("document-indexing", {
    connection: {
        host: process.env.REDIS_HOST,
        port: Number(process.env.REDIS_PORT),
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

export const enqueueDocumentIndexing = async (documentId) => {
    const id = String(documentId);
    const jobId = `index-${id}`;
    const existingJob = await documentQueue.getJob(jobId);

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

    return documentQueue.add(
        "embed-document",
        {
            documentId: id
        },
        {
            jobId
        }
    );
};

export default documentQueue;
