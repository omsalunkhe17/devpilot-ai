
import workspaceModel from "../models/workspace.model.js";
import documentModel from "../models/document.model.js";

import splitTextIntoChunks from "../utils/textSplitter.js";
import generateDocumentEmbeddings from "../services/documentEmbedding.service.js";
import storeDocumentChunks from "../services/vectorStore.service.js";
import {
    classifyPdfError,
    extractPdfContent
} from "../utils/pdfExtractor.js";

import deleteDocumentVectors from "../services/deleteDocumentVectors.service.js";
import removeDocumentJob from "../queues/removeDocumentJob.js";
import documentQueue, {
    enqueueDocumentIndexing
} from "../queues/document.queue.js";

const toPublicDocument = (document) => ({
    _id: document._id,
    name: document.name,
    workspace: document.workspace,
    status: document.status,
    fileSize: document.fileSize || 0,
    mimeType: document.mimeType || "application/pdf",
    totalPages: document.totalPages || 0,
    embeddingStatus: document.embeddingStatus,
    processingStage: document.processingStage || "queued",
    processingError: document.processingError || "",
    createdAt: document.createdAt
});

const processSingleUploadedFile = async ({ file, workspace, userId }) => {
    let parsedPdf;

    try {
        parsedPdf = await extractPdfContent(file.buffer);
    } catch (pdfError) {
        return {
            ok: false,
            statusCode: 400,
            fileName: file.originalname,
            message: classifyPdfError(pdfError)
        };
    }

    if (!parsedPdf.extractedText) {
        return {
            ok: false,
            statusCode: 400,
            fileName: file.originalname,
            message: "No readable text found in this PDF"
        };
    }

    const document = await documentModel.create({
        name: file.originalname,
        workspace: workspace._id,
        owner: userId,
        status: "completed",
        fileSize: file.size || file.buffer?.length || 0,
        mimeType: file.mimetype || "application/pdf",
        totalPages: parsedPdf.totalPages,
        pages: parsedPdf.pages,
        embeddingStatus: "pending",
        processingStage: "queued",
        processingError: "",
        extractedText: parsedPdf.extractedText
    });

    try {
        await enqueueDocumentIndexing(document._id);
    } catch (queueError) {
        document.embeddingStatus = "failed";
        document.processingStage = "failed";
        document.processingError =
            "Document uploaded, but background indexing could not be scheduled. Please retry.";
        await document.save();

        console.error("Queue insertion error:", queueError);

        return {
            ok: false,
            statusCode: 503,
            fileName: file.originalname,
            document: toPublicDocument(document),
            message: "Document uploaded, but indexing could not be scheduled"
        };
    }

    return {
        ok: true,
        statusCode: 201,
        document: toPublicDocument(document)
    };
};

// 1. Upload document and enqueue indexing
export const uploadDocument = async (req, res) => {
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

        const outcome = await processSingleUploadedFile({
            file: req.file,
            workspace,
            userId: req.user.userId
        });

        if (!outcome.ok) {
            return res.status(outcome.statusCode).json({
                message: outcome.message,
                documentId: outcome.document
                    ? String(outcome.document._id)
                    : undefined,
                embeddingStatus: outcome.document?.embeddingStatus,
                document: outcome.document
            });
        }

        return res.status(201).json({
            message: "Document uploaded and indexing queued",
            document: outcome.document
        });

    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        console.error("Document upload error:", error);

        return res.status(500).json({
            message: "Failed to upload document"
        });
    }
};

// 1b. Bulk upload PDF documents
export const uploadDocumentsBulk = async (req, res) => {
    try {
        const files = req.files || [];

        if (!files.length) {
            return res.status(400).json({
                message: "Please select at least one PDF file"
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

        const uploaded = [];
        const failed = [];

        for (const file of files) {
            const outcome = await processSingleUploadedFile({
                file,
                workspace,
                userId: req.user.userId
            });

            if (outcome.ok) {
                uploaded.push(outcome.document);
            } else {
                failed.push({
                    fileName: outcome.fileName,
                    message: outcome.message,
                    document: outcome.document
                });
            }
        }

        const statusCode = uploaded.length > 0 ? 201 : 400;

        return res.status(statusCode).json({
            message:
                uploaded.length > 0 && failed.length === 0
                    ? `${uploaded.length} document${uploaded.length === 1 ? "" : "s"} uploaded and queued`
                    : uploaded.length > 0
                      ? `${uploaded.length} uploaded, ${failed.length} failed`
                      : "All selected documents failed validation",
            uploaded,
            failed
        });
    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        console.error("Bulk document upload error:", error);

        return res.status(500).json({
            message: "Failed to upload documents"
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
            .select("-extractedText -pages")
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
        document.processingStage = "processing";
        document.processingError = "";
        await document.save();

        const chunks = await generateDocumentEmbeddings({
            extractedText: document.extractedText,
            pages: document.pages
        });

        const result = await storeDocumentChunks({
            documentId: document._id,
            workspaceId: document.workspace,
            documentName: document.name,
            chunks
        });

        document.embeddingStatus = "completed";
        document.processingStage = "completed";
        document.processingError = "";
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
                    $set: {
                        embeddingStatus: "pending",
                        processingStage: "queued",
                        processingError: ""
                    }
                },
                {
                    new: true
                }
            )
            .select("-extractedText -pages");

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
                        $set: {
                            embeddingStatus: "failed",
                            processingStage: "failed",
                            processingError:
                                "Failed to schedule background indexing retry. Please try again."
                        }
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
            document: toPublicDocument(document)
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

// 7. Secure document preview (extracted pages / text only, never raw filesystem paths)
export const previewDocument = async (req, res) => {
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

        const workspace = await workspaceModel
            .findOne({
                _id: document.workspace,
                owner: req.user.userId
            })
            .select("_id name");

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        const pages =
            Array.isArray(document.pages) && document.pages.length > 0
                ? document.pages.map((page) => ({
                      pageNumber: page.pageNumber,
                      text: page.text
                  }))
                : [];

        return res.status(200).json({
            document: {
                _id: document._id,
                name: document.name,
                workspace: document.workspace,
                workspaceName: workspace.name,
                fileSize: document.fileSize || 0,
                mimeType: document.mimeType || "application/pdf",
                totalPages: document.totalPages || pages.length,
                hasPageNumbers: pages.length > 0,
                pages,
                extractedText:
                    pages.length === 0 ? document.extractedText || "" : "",
                embeddingStatus: document.embeddingStatus,
                processingStage: document.processingStage || "queued",
                createdAt: document.createdAt
            }
        });
    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid document ID"
            });
        }

        console.error("Document preview error:", error);

        return res.status(500).json({
            message: "Failed to load document preview"
        });
    }
};
