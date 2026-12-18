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

const router = express.Router();

// 1. Test document chunking
router.get("/chunk/:documentId", authUser, testDocumentChunking);

// 2. Secure document preview
router.get("/:documentId/preview", authUser, previewDocument);

// 3. Get workspace documents
router.get("/:workspaceId", authUser, getWorkspaceDocuments);

// 4. Generate embeddings and store document chunks in Pinecone
router.post("/:documentId/embed", authUser, embedDocument);

// 5. Retry failed document indexing
router.post("/:documentId/retry", authUser, retryDocumentIndexing);

// 6. Bulk upload documents
router.post(
    "/:workspaceId/bulk",
    authUser,
    handleUploadMiddleware(upload.array("documents", MAX_BULK_FILES)),
    uploadDocumentsBulk
);

// 7. Upload a single document
router.post(
    "/:workspaceId",
    authUser,
    handleUploadMiddleware(upload.single("document")),
    uploadDocument
);

// 8. Delete document
router.delete("/:documentId", authUser, deleteDocument);

export default router;
