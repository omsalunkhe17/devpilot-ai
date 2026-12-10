
import pdfParse from "pdf-parse/lib/pdf-parse.js";

import workspaceModel from "../models/workspace.model.js";
import documentModel from "../models/document.model.js";

import splitTextIntoChunks from "../utils/textSplitter.js";
import generateDocumentEmbeddings from "../services/documentEmbedding.service.js";
import storeDocumentChunks from "../services/vectorStore.service.js";

import deleteDocumentVectors from "../services/deleteDocumentVectors.service.js";
import removeDocumentJob from "../queues/removeDocumentJob.js";
import documentQueue from "../queues/document.queue.js";

import { enqueueDocumentIndexing } from "../queues/document.queue.js";

// 1. Upload document and enqueue indexing
export const uploadDocument = async (req, res) => {
    let document;

    try {
        if (!req.file) {
            return res.status(400).json({
                message: "Please upload a PDF file"
            });
        }

        const { workspaceId } = req.params;

        const workspace = await workspaceModel.findOne({
            _id: workspaceId,
            owner: req.user.userId
        });

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        const pdfData = await pdfParse(req.file.buffer);
        const extractedText = pdfData.text.trim();

        if (!extractedText) {
            return res.status(400).json({
                message: "No readable text found in this PDF"
            });
        }

        document = await documentModel.create({
            name: req.file.originalname,
            workspace: workspace._id,
            owner: req.user.userId,
            status: "completed",
            embeddingStatus: "pending",
            extractedText
        });

        try {
            await enqueueDocumentIndexing(document._id);
        } catch (queueError) {
            document.embeddingStatus = "failed";
            await document.save();

            console.error("Queue insertion error:", queueError);

            return res.status(503).json({
                message: "Document uploaded, but indexing could not be scheduled",
                documentId: String(document._id),
                embeddingStatus: document.embeddingStatus
            });
        }

        return res.status(201).json({
            message: "Document uploaded and indexing queued",
            document: {
                _id: document._id,
                name: document.name,
                workspace: document.workspace,
                status: document.status,
                embeddingStatus: document.embeddingStatus,
                createdAt: document.createdAt
            }
        });

    } catch (error) {
        console.error("Document upload error:", error);

        return res.status(500).json({
            message: "Failed to upload document",
            documentId: document ? String(document._id) : undefined
        });
    }
};


// 2. Get documents belonging to a workspace
export const getWorkspaceDocuments = async (req, res) => {
    try {
        const { workspaceId } = req.params;

        const workspace = await workspaceModel.findOne({
            _id: workspaceId,
            owner: req.user.userId
        });

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        const documents = await documentModel
            .find({
                workspace: workspace._id,
                owner: req.user.userId
            })
            .select("-extractedText")
            .sort({ createdAt: -1 });

        return res.status(200).json({
            documents
        });

    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        console.error("Fetch documents error:", error);

        return res.status(500).json({
            message: "Failed to fetch documents"
        });
    }
};


// 3. Test document chunking
export const testDocumentChunking = async (req, res) => {
    try {
        const { documentId } = req.params;

        const document = await documentModel.findOne({
            _id: documentId,
            owner: req.user.userId
        });

        if (!document) {
            return res.status(404).json({
                message: "Document not found"
            });
        }

        if (!document.extractedText?.trim()) {
            return res.status(400).json({
                message: "No extracted text available"
            });
        }

        const chunks = await splitTextIntoChunks(
            document.extractedText
        );

        return res.status(200).json({
            message: "Document chunked successfully",
            documentName: document.name,
            totalChunks: chunks.length,
            chunks
        });

    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid document ID"
            });
        }

        console.error("Document chunking error:", error);

        return res.status(500).json({
            message: "Failed to chunk document"
        });
    }
};


// 4. Manual embedding endpoint (useful for re-indexing)
export const embedDocument = async (req, res) => {
    let document;

    try {
        const { documentId } = req.params;

        document = await documentModel.findOne({
            _id: documentId,
            owner: req.user.userId
        });

        if (!document) {
            return res.status(404).json({
                message: "Document not found"
            });
        }

        if (!document.extractedText?.trim()) {
            return res.status(400).json({
                message: "No extracted text available"
            });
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

        return res.status(200).json({
            message: "Document embedded and stored successfully",
            documentId: document._id,
            workspaceId: document.workspace,
            embeddingStatus: document.embeddingStatus,
            totalChunks: chunks.length,
            storedCount: result.storedCount
        });

    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid document ID"
            });
        }

        console.error("Document embedding error:", error);

        return res.status(500).json({
            message: "Failed to embed document"
        });
    }
};


// 5. Retry failed document indexing
export const retryDocumentIndexing = async (req, res) => {
    try {
        const { documentId } = req.params;

        const existingDocument = await documentModel.findOne({
            _id: documentId,
            owner: req.user.userId
        });

        if (!existingDocument) {
            return res.status(404).json({
                message: "Document not found"
            });
        }

        if (existingDocument.embeddingStatus !== "failed") {
            return res.status(409).json({
                message: "Only failed documents can be retried",
                embeddingStatus: existingDocument.embeddingStatus
            });
        }

        if (!existingDocument.extractedText?.trim()) {
            return res.status(400).json({
                message: "No extracted text available"
            });
        }

        const document = await documentModel
            .findOneAndUpdate(
                {
                    _id: documentId,
                    owner: req.user.userId,
                    embeddingStatus: "failed"
                },
                {
                    $set: { embeddingStatus: "pending" }
                },
                {
                    new: true
                }
            )
            .select("-extractedText");

        if (!document) {
            return res.status(409).json({
                message: "Document indexing retry is already in progress or status changed"
            });
        }

        try {
            await enqueueDocumentIndexing(document._id);
        } catch (queueError) {
            try {
                await documentModel.findOneAndUpdate(
                    {
                        _id: document._id,
                        embeddingStatus: "pending"
                    },
                    {
                        $set: { embeddingStatus: "failed" }
                    }
                );
            } catch (revertError) {
                console.error(
                    "Failed to revert document status after queue error:",
                    revertError
                );
            }

            console.error("Queue retry error:", queueError);

            return res.status(503).json({
                message: "Failed to schedule document indexing retry",
                documentId: String(document._id),
                embeddingStatus: "failed"
            });
        }

        return res.status(200).json({
            message: "Document indexing retry queued",
            document: {
                _id: document._id,
                name: document.name,
                workspace: document.workspace,
                status: document.status,
                embeddingStatus: document.embeddingStatus,
                createdAt: document.createdAt
            }
        });

    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid document ID"
            });
        }

        console.error("Document retry error:", error);

        return res.status(500).json({
            message: "Failed to retry document indexing"
        });
    }
};

// 6. Delete document
export const deleteDocument = async (req, res) => {
    try {
        const { documentId } = req.params;

        const document = await documentModel.findOne({
            _id: documentId,
            owner: req.user.userId
        });

        if (!document) {
            return res.status(404).json({
                message: "Document not found"
            });
        }

        const jobId = `index-${String(documentId)}`;
        const job = await documentQueue.getJob(jobId);

        if (job) {
            const state = await job.getState();

            if (state === "active") {
                return res.status(409).json({
                    message: "Cannot delete document while indexing is in progress"
                });
            }
        }

        const jobRemoval = await removeDocumentJob(documentId);

        if (jobRemoval.state === "active") {
            return res.status(409).json({
                message: "Cannot delete document while indexing is in progress"
            });
        }

        await deleteDocumentVectors(documentId);

        await documentModel.deleteOne({
            _id: document._id,
            owner: req.user.userId
        });

        return res.status(200).json({
            message: "Document and its indexed vectors deleted successfully"
        });

    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid document ID"
            });
        }

        console.error("Document deletion error:", error);

        return res.status(500).json({
            message: "Failed to delete document"
        });
    }
};
