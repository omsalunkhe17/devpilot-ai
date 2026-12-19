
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
import {
    enqueueDocumentIndexing,
    getDocumentQueue
} from "../queues/document.queue.js";
import { enqueuePendingVectorCleanup } from "../services/vectorCleanupReconciliation.service.js";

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

const assertWorkspaceActive = async (workspaceId, userId) => {
    const workspace = await workspaceModel
        .findOne({ _id: workspaceId, owner: userId })
        .select("_id isDeleting");

    if (!workspace) {
        return {
            ok: false,
            statusCode: 404,
            message: "Workspace not found"
        };
    }

    if (workspace.isDeleting) {
        return {
            ok: false,
            statusCode: 409,
            message: "Workspace is currently being deleted"
        };
    }

    return { ok: true, workspace };
};

const processSingleUploadedFile = async ({
    file,
    workspace,
    userId,
    deps = {}
}) => {
    const extractPdfFn = deps.extractPdfContent || extractPdfContent;
    const enqueueFn = deps.enqueueDocumentIndexing || enqueueDocumentIndexing;
    const removeJobFn = deps.removeDocumentJob || removeDocumentJob;
    const enqueueCleanupFn =
        deps.enqueuePendingVectorCleanup || enqueuePendingVectorCleanup;
    let parsedPdf;

    try {
        parsedPdf = await extractPdfFn(file.buffer);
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

    // Re-check workspace ownership and isDeleting immediately before creating Document
    const preCreateCheck = await assertWorkspaceActive(workspace._id, userId);
    if (!preCreateCheck.ok) {
        return {
            ok: false,
            statusCode: preCreateCheck.statusCode,
            fileName: file.originalname,
            message: preCreateCheck.message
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

    // Re-check immediately before enqueueing BullMQ indexing job
    const preEnqueueCheck = await assertWorkspaceActive(workspace._id, userId);
    if (!preEnqueueCheck.ok) {
        try {
            await documentModel.deleteOne({ _id: document._id, owner: userId });
        } catch (deleteErr) {
            console.error("Failed to delete aborted upload document:", {
                documentId: String(document._id),
                workspaceId: String(workspace._id),
                stage: "pre_enqueue_delete",
                error: deleteErr.message
            });
            await enqueueCleanupFn({
                documentId: document._id,
                workspaceId: workspace._id,
                reason: "upload_abort_doc_delete_failed"
            }).catch((enqErr) => {
                console.error(
                    "Failed to persist cleanup record for aborted upload:",
                    enqErr.message
                );
            });
        }
        return {
            ok: false,
            statusCode: preEnqueueCheck.statusCode,
            fileName: file.originalname,
            message: preEnqueueCheck.message
        };
    }

    try {
        await enqueueFn(document._id, workspace._id);
    } catch (queueError) {
        await documentModel
            .findOneAndUpdate(
                { _id: document._id, owner: userId },
                {
                    $set: {
                        embeddingStatus: "failed",
                        processingStage: "failed",
                        processingError:
                            "Document uploaded, but background indexing could not be scheduled. Please retry."
                    }
                }
            )
            .catch((revertErr) => {
                console.error("Failed to mark upload document failed:", {
                    documentId: String(document._id),
                    workspaceId: String(workspace._id),
                    error: revertErr.message
                });
            });

        console.error("Queue insertion error:", queueError);

        return {
            ok: false,
            statusCode: 503,
            fileName: file.originalname,
            document: toPublicDocument(document),
            message: "Document uploaded, but indexing could not be scheduled"
        };
    }

    // Final check after enqueue: if deletion began concurrently, clean up job & doc
    // and persist durable cleanup intent whenever job removal or doc deletion fails.
    const postEnqueueCheck = await assertWorkspaceActive(workspace._id, userId);
    if (!postEnqueueCheck.ok) {
        let needsDurableCleanup = false;

        try {
            const removal = await removeJobFn(document._id);
            if (removal?.state === "active") {
                needsDurableCleanup = true;
            }
        } catch (removeErr) {
            needsDurableCleanup = true;
            console.error("Failed to remove aborted upload job:", {
                documentId: String(document._id),
                workspaceId: String(workspace._id),
                stage: "post_enqueue_job_remove",
                error: removeErr.message
            });
        }

        try {
            await documentModel.deleteOne({ _id: document._id, owner: userId });
        } catch (deleteErr) {
            needsDurableCleanup = true;
            console.error("Failed to delete aborted upload document:", {
                documentId: String(document._id),
                workspaceId: String(workspace._id),
                stage: "post_enqueue_doc_delete",
                error: deleteErr.message
            });
        }

        if (needsDurableCleanup) {
            await enqueueCleanupFn({
                documentId: document._id,
                workspaceId: workspace._id,
                reason: "upload_abort_post_enqueue_cleanup"
            }).catch((enqErr) => {
                console.error(
                    "Failed to persist durable cleanup for aborted upload:",
                    enqErr.message
                );
            });
        }

        return {
            ok: false,
            statusCode: postEnqueueCheck.statusCode,
            fileName: file.originalname,
            message: postEnqueueCheck.message
        };
    }

    return {
        ok: true,
        statusCode: 201,
        document: toPublicDocument(document)
    };
};

export { processSingleUploadedFile };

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

        if (workspace.isDeleting) {
            return res.status(409).json({
                message: "Workspace is currently being deleted"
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

        if (workspace.isDeleting) {
            return res.status(409).json({
                message: "Workspace is currently being deleted"
            });
        }

        const uploaded = [];
        const failed = [];
        let abortedByDeletion = false;

        for (let i = 0; i < files.length; i += 1) {
            const file = files[i];

            // Check workspace is still active BEFORE running PDF extraction on this file
            const activeCheck = await assertWorkspaceActive(
                workspace._id,
                req.user.userId
            );
            if (!activeCheck.ok) {
                abortedByDeletion = activeCheck.statusCode === 409;
                for (let j = i; j < files.length; j += 1) {
                    failed.push({
                        fileName: files[j].originalname,
                        message:
                            j === i
                                ? activeCheck.message
                                : "Skipped because workspace deletion is in progress"
                    });
                }
                break;
            }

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

                // Stop immediately if workspace deletion began; do not parse remaining files
                if (outcome.statusCode === 409) {
                    abortedByDeletion = true;
                    for (let j = i + 1; j < files.length; j += 1) {
                        failed.push({
                            fileName: files[j].originalname,
                            message:
                                "Skipped because workspace deletion is in progress"
                        });
                    }
                    break;
                }
            }
        }

        const statusCode = abortedByDeletion
            ? 409
            : uploaded.length > 0
              ? 201
              : 400;

        return res.status(statusCode).json({
            message: abortedByDeletion
                ? uploaded.length > 0
                    ? `Workspace deletion started. ${uploaded.length} uploaded before deletion, ${failed.length} failed or skipped.`
                    : "Workspace deletion started. Remaining uploads were skipped."
                : uploaded.length > 0 && failed.length === 0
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

        const embedWorkspace = await workspaceModel
            .findOne({ _id: document.workspace, owner: req.user.userId })
            .select("_id isDeleting");

        if (!embedWorkspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        if (embedWorkspace.isDeleting) {
            return res.status(409).json({
                message: "Workspace is currently being deleted"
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

        const embedWorkspace = await workspaceModel
            .findOne({ _id: document.workspace, owner: req.user.userId })
            .select("_id isDeleting");

        if (!embedWorkspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        if (embedWorkspace.isDeleting) {
            return res.status(409).json({
                message: "Workspace is currently being deleted"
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

        const retryWorkspace = await workspaceModel
            .findOne({
                _id: existingDocument.workspace,
                owner: req.user.userId
            })
            .select("_id isDeleting");

        if (!retryWorkspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        if (retryWorkspace.isDeleting) {
            return res.status(409).json({
                message: "Workspace is currently being deleted"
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
                    returnDocument: "after"
                }
            )
            .select("-extractedText -pages");

        if (!document) {
            return res.status(409).json({
                message: "Document indexing retry is already in progress or status changed"
            });
        }

        // Re-check immediately before enqueueing retry job
        const preEnqueueRetry = await assertWorkspaceActive(
            existingDocument.workspace,
            req.user.userId
        );
        if (!preEnqueueRetry.ok) {
            await documentModel
                .findOneAndUpdate(
                    {
                        _id: document._id,
                        owner: req.user.userId,
                        embeddingStatus: "pending"
                    },
                    {
                        $set: {
                            embeddingStatus: "failed",
                            processingStage: "failed",
                            processingError:
                                "Workspace deletion started before retry could be queued."
                        }
                    }
                )
                .catch((revertErr) => {
                    console.error("Failed to revert retry document status:", {
                        documentId: String(document._id),
                        workspaceId: String(existingDocument.workspace),
                        stage: "pre_enqueue_retry_revert",
                        error: revertErr.message
                    });
                });

            return res.status(preEnqueueRetry.statusCode).json({
                message: preEnqueueRetry.message
            });
        }

        try {
            await enqueueDocumentIndexing(
                document._id,
                existingDocument.workspace
            );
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

        // Post-enqueue check: if deletion began concurrently, remove job & revert state
        // and persist durable vector cleanup if job removal fails.
        const postEnqueueRetry = await assertWorkspaceActive(
            existingDocument.workspace,
            req.user.userId
        );
        if (!postEnqueueRetry.ok) {
            let needsDurableCleanup = false;

            try {
                const removal = await removeDocumentJob(document._id);
                if (removal?.state === "active") {
                    needsDurableCleanup = true;
                }
            } catch (removeErr) {
                needsDurableCleanup = true;
                console.error("Failed to remove aborted retry job:", {
                    documentId: String(document._id),
                    workspaceId: String(existingDocument.workspace),
                    stage: "post_enqueue_retry_job_remove",
                    error: removeErr.message
                });
            }

            await documentModel
                .findOneAndUpdate(
                    {
                        _id: document._id,
                        owner: req.user.userId,
                        embeddingStatus: "pending"
                    },
                    {
                        $set: {
                            embeddingStatus: "failed",
                            processingStage: "failed",
                            processingError:
                                "Workspace deletion started while retry was being queued."
                        }
                    }
                )
                .catch((revertErr) => {
                    console.error("Failed to revert aborted retry document:", {
                        documentId: String(document._id),
                        workspaceId: String(existingDocument.workspace),
                        stage: "post_enqueue_retry_revert",
                        error: revertErr.message
                    });
                });

            if (needsDurableCleanup) {
                await enqueuePendingVectorCleanup({
                    documentId: document._id,
                    workspaceId: existingDocument.workspace,
                    reason: "retry_abort_post_enqueue_cleanup"
                }).catch((enqErr) => {
                    console.error(
                        "Failed to persist durable cleanup for aborted retry:",
                        enqErr.message
                    );
                });
            }

            return res.status(postEnqueueRetry.statusCode).json({
                message: postEnqueueRetry.message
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

        const docWorkspace = await workspaceModel
            .findOne({ _id: document.workspace, owner: req.user.userId })
            .select("_id isDeleting");

        if (docWorkspace?.isDeleting) {
            return res.status(409).json({
                message: "Workspace deletion is already in progress"
            });
        }

        const jobId = `index-${String(documentId)}`;
        const job = await getDocumentQueue().getJob(jobId);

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
