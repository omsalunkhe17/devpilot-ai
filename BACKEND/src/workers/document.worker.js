
import "dotenv/config";
import { Worker } from "bullmq";

import documentModel from "../models/document.model.js";
import generateDocumentEmbeddings from "../services/documentEmbedding.service.js";
import storeDocumentChunks from "../services/vectorStore.service.js";

const worker = new Worker(
    "document-indexing",
    async (job) => {
        const { documentId } = job.data;

        const document = await documentModel.findById(documentId);

        if (!document) {
            throw new Error("Document not found");
        }

        try {
            if (!document.extractedText?.trim()) {
                throw new Error("Document has no extracted text");
            }

            document.embeddingStatus = "processing";
            await document.save();

            const chunks = await generateDocumentEmbeddings(
                document.extractedText
            );

            const result = await storeDocumentChunks({
                documentId: document._id,
                workspaceId: document.workspace,
                chunks
            });

            document.embeddingStatus = "completed";
            await document.save();

            return {
                documentId: String(document._id),
                totalChunks: chunks.length,
                storedCount: result.storedCount
            };
        } catch (error) {
            console.error(
                `Indexing attempt ${job.attemptsMade + 1} failed for document ${documentId}:`,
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
    if (job && job.attemptsMade >= job.opts.attempts) {
        try {
            await documentModel.findByIdAndUpdate(
                job.data.documentId,
                { embeddingStatus: "failed" }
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
