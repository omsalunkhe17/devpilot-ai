import documentModel from "../models/document.model.js";
import workspaceModel from "../models/workspace.model.js";
import generateDocumentEmbeddings from "./documentEmbedding.service.js";
import storeDocumentChunks from "./vectorStore.service.js";
import deleteDocumentVectors from "./deleteDocumentVectors.service.js";
import { acquireWorkspaceIndexingToken } from "./redisLock.service.js";
import {
    LEASE_LOSS_CLEANUP_REASON,
    enqueuePendingVectorCleanup,
    markVectorCleanupCompleted,
    markVectorCleanupFailed
} from "./vectorCleanupReconciliation.service.js";

/**
 * Testable document-indexing processor with:
 *  - Fail-closed workspace indexing lease with ownership-loss detection (assertHeld)
 *  - Durable PendingVectorCleanup outbox persisted before vector cleanup attempts
 *  - Idempotent vector cleanup even if MongoDB Document is already deleted
 *  - Partial-batch upsert cleanup + post-upsert cleanup with durable retry guarantees
 */
export const processDocumentIndexingJob = async (jobData, deps = {}) => {
    const { documentId } = jobData || {};
    const docModel = deps.documentModel || documentModel;
    const wsModel = deps.workspaceModel || workspaceModel;
    const embedFn = deps.generateDocumentEmbeddings || generateDocumentEmbeddings;
    const storeFn = deps.storeDocumentChunks || storeDocumentChunks;
    const deleteVectorsFn = deps.deleteDocumentVectors || deleteDocumentVectors;
    const acquireLeaseFn =
        deps.acquireWorkspaceIndexingToken || acquireWorkspaceIndexingToken;
    const enqueueCleanupFn =
        deps.enqueuePendingVectorCleanup || enqueuePendingVectorCleanup;
    const markCleanupCompletedFn =
        deps.markVectorCleanupCompleted || markVectorCleanupCompleted;
    const markCleanupFailedFn =
        deps.markVectorCleanupFailed || markVectorCleanupFailed;

    const isWorkspaceActive = async (workspaceId) => {
        const ws = await wsModel
            .findById(workspaceId)
            .select("_id isDeleting");
        return Boolean(ws && !ws.isDeleting);
    };

    const durableCleanupOrThrow = async (targetDocumentId, workspaceId, reason) => {
        await enqueueCleanupFn({
            documentId: targetDocumentId,
            workspaceId: workspaceId || "unknown",
            reason
        });

        try {
            await deleteVectorsFn(targetDocumentId);
            await markCleanupCompletedFn({ documentId: targetDocumentId });
        } catch (cleanupError) {
            await markCleanupFailedFn({
                documentId: targetDocumentId,
                error: cleanupError
            }).catch((markErr) => {
                console.error(
                    `Failed to update cleanup record for document ${targetDocumentId}:`,
                    markErr.message
                );
            });
            throw cleanupError;
        }

        return {
            skipped: true,
            cleanedUp: true,
            documentId: String(targetDocumentId || ""),
            reason
        };
    };

    const document = await docModel.findById(documentId);

    // Even if MongoDB Document has already been deleted (e.g., retry after cleanup failure),
    // persist/update durable cleanup and delete any leftover vectors by documentId prefix.
    if (!document) {
        if (documentId) {
            return durableCleanupOrThrow(
                documentId,
                jobData?.workspaceId || "unknown",
                "document_missing_retry"
            );
        }
        return {
            skipped: true,
            cleanedUp: false,
            documentId: "",
            reason: "Document ID missing"
        };
    }

    let indexingLease = null;
    try {
        indexingLease = await acquireLeaseFn({
            workspaceId: document.workspace
        });

        if (!(await isWorkspaceActive(document.workspace))) {
            return await durableCleanupOrThrow(
                document._id,
                document.workspace,
                "workspace_deleting_before_embed"
            );
        }

        if (!document.extractedText?.trim()) {
            throw new Error("Document has no extracted text");
        }

        // Check lease ownership BEFORE starting embeddings
        indexingLease.assertHeld?.();

        await docModel.findOneAndUpdate(
            { _id: document._id },
            {
                $set: {
                    embeddingStatus: "processing",
                    processingStage: "processing",
                    processingError: ""
                }
            }
        );

        const chunks = await embedFn({
            extractedText: document.extractedText,
            pages: document.pages
        });

        // Check lease ownership AND workspace state BEFORE starting Pinecone upsert
        indexingLease.assertHeld?.();
        if (!(await isWorkspaceActive(document.workspace))) {
            return await durableCleanupOrThrow(
                document._id,
                document.workspace,
                "workspace_deleting_before_upsert"
            );
        }

        await docModel.findOneAndUpdate(
            { _id: document._id },
            {
                $set: {
                    processingStage: "indexing"
                }
            }
        );

        let result;
        try {
            result = await storeFn({
                documentId: document._id,
                workspaceId: document.workspace,
                documentName: document.name,
                chunks
            });
        } catch (upsertError) {
            // If upsert failed midway (partial batch) and workspace is deleting or missing,
            // persist durable cleanup and try deleting any partial vectors immediately.
            const stillActive = await isWorkspaceActive(document.workspace);
            if (!stillActive) {
                await durableCleanupOrThrow(
                    document._id,
                    document.workspace,
                    "partial_upsert_workspace_deleting"
                );
            }
            throw upsertError;
        }

        // Post-upsert check: verify workspace state first. If deletion started during upsert,
        // durably enqueue & execute vector cleanup (throwing if cleanup fails).
        if (!(await isWorkspaceActive(document.workspace))) {
            return await durableCleanupOrThrow(
                document._id,
                document.workspace,
                "workspace_deleting_during_upsert"
            );
        }

        // If lease ownership was lost during upsert (e.g., Redis disconnect/expiry),
        // persist a delayed reconciliation marker or fail without falsely marking completed.
        if (indexingLease.lost) {
            await enqueueCleanupFn({
                documentId: document._id,
                workspaceId: document.workspace,
                reason: LEASE_LOSS_CLEANUP_REASON,
                reconcileDelayMs: 60_000
            }).catch((enqErr) => {
                console.error(
                    `Failed to enqueue reconciliation for doc ${document._id}:`,
                    enqErr.message
                );
            });
            indexingLease.assertHeld();
        }

        await docModel.findOneAndUpdate(
            { _id: document._id },
            {
                $set: {
                    embeddingStatus: "completed",
                    processingStage: "completed",
                    processingError: ""
                }
            }
        );

        return {
            documentId: String(document._id),
            totalChunks: chunks.length,
            storedCount: result.storedCount
        };
    } finally {
        if (indexingLease) {
            await indexingLease.release();
        }
    }
};
