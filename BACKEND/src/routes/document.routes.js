import express from "express";
import {
    uploadDocument,
    uploadDocumentsBulk,
    getWorkspaceDocuments,
    testDocumentChunking,
    embedDocument,
    retryDocumentIndexing,
    deleteDocument,
    previewDocument
} from "../controllers/document.controller.js";

import upload, {
    MAX_BULK_FILES,
    handleUploadMiddleware
} from "../middleware/upload.middleware.js";
import { authUser } from "../middleware/auth.middleware.js";
import {
    createRateLimiter,
    getUserRateLimitKey
} from "../middleware/rateLimit.middleware.js";

const router = express.Router();

const uploadSingleLimiter = createRateLimiter({
    keyPrefix: "doc-upload",
    windowSeconds: 5 * 60,
    maxRequests: 20,
    keyGenerator: getUserRateLimitKey,
    message: "Too many document uploads. Please wait a few minutes and try again."
});

const uploadBulkLimiter = createRateLimiter({
    keyPrefix: "doc-bulk-upload",
    windowSeconds: 5 * 60,
    maxRequests: 10,
    keyGenerator: getUserRateLimitKey,
    message: "Too many bulk uploads. Please wait a few minutes and try again."
});

const embedLimiter = createRateLimiter({
    keyPrefix: "doc-embed",
    windowSeconds: 5 * 60,
    maxRequests: 10,
    keyGenerator: getUserRateLimitKey,
    message: "Too many embedding requests. Please wait a few minutes and try again."
});

const retryLimiter = createRateLimiter({
    keyPrefix: "doc-retry",
    windowSeconds: 5 * 60,
    maxRequests: 15,
    keyGenerator: getUserRateLimitKey,
    message: "Too many indexing retry requests. Please wait a few minutes and try again."
});

// 1. Test document chunking
router.get("/chunk/:documentId", authUser, testDocumentChunking);

// 2. Secure document preview
router.get("/:documentId/preview", authUser, previewDocument);

// 3. Get workspace documents
router.get("/:workspaceId", authUser, getWorkspaceDocuments);

// 4. Generate embeddings and store document chunks in Pinecone
router.post("/:documentId/embed", authUser, embedLimiter, embedDocument);

// 5. Retry failed document indexing
router.post("/:documentId/retry", authUser, retryLimiter, retryDocumentIndexing);

// 6. Bulk upload documents
router.post(
    "/:workspaceId/bulk",
    authUser,
    uploadBulkLimiter,
    handleUploadMiddleware(upload.array("documents", MAX_BULK_FILES)),
    uploadDocumentsBulk
);

// 7. Upload a single document
router.post(
    "/:workspaceId",
    authUser,
    uploadSingleLimiter,
    handleUploadMiddleware(upload.single("document")),
    uploadDocument
);

// 8. Delete document
router.delete("/:documentId", authUser, deleteDocument);

export default router;
