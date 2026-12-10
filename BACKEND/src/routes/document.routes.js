
import express from "express";
import {
    uploadDocument,
    getWorkspaceDocuments,
    testDocumentChunking,
    embedDocument,
    retryDocumentIndexing
} from "../controllers/document.controller.js";

import upload from "../middleware/upload.middleware.js";
import { authUser } from "../middleware/auth.middleware.js";
import { deleteDocument } from "../controllers/document.controller.js";

const router = express.Router();

// 1. Test document chunking
router.get(
    "/chunk/:documentId",
    authUser,
    testDocumentChunking
);

// 2. Get workspace documents
router.get(
    "/:workspaceId",
    authUser,
    getWorkspaceDocuments
);

// 3. Generate embeddings and store document chunks in Pinecone
router.post(
    "/:documentId/embed",
    authUser,
    embedDocument
);

// 4. Retry failed document indexing
router.post(
    "/:documentId/retry",
    authUser,
    retryDocumentIndexing
);

// 5. Upload a document
router.post(
    "/:workspaceId",
    authUser,
    upload.single("document"),
    uploadDocument
);

router.delete(
    "/:documentId",
    authUser,
    deleteDocument
);
export default router;
