import "dotenv/config";
import { Worker } from "bullmq";

import documentModel from "../models/document.model.js";
import { sanitizeProcessingError } from "../utils/pdfExtractor.js";
import { processDocumentIndexingJob } from "../services/documentIndexingJob.service.js";

const worker = new Worker(
    "document-indexing",
    async (job) => {
        try {
            return await processDocumentIndexingJob(job.data);
        } catch (error) {
            console.error(
                `Indexing attempt ${job.attemptsMade + 1} failed for document ${job.data?.documentId}:`,
                error.message
            );

            throw error;
        }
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

worker.on("completed", async (job, result) => {
    console.log(`Document indexing completed: ${job.id}`, result);
});

worker.on("failed", async (job, error) => {
    console.error(`Document indexing failed: ${job?.id}`, error.message);

    // Only mark failed when all configured attempts are exhausted
    if (job && job.attemptsMade >= (job.opts?.attempts ?? 1)) {
        try {
            await documentModel.findByIdAndUpdate(
                job.data.documentId,
                {
                    embeddingStatus: "failed",
                    processingStage: "failed",
                    processingError: sanitizeProcessingError(error)
                }
            );
        } catch (dbError) {
            console.error(
                "Could not update document failure status:",
                dbError.message
            );
        }
    }
});

worker.on("error", (error) => {
    console.error("BullMQ worker error:", error.message);
});

console.log("Document indexing worker started");

export default worker;
