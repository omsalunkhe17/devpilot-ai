import { randomUUID } from "node:crypto";
import PendingVectorCleanup from "../models/pendingVectorCleanup.model.js";
import PendingTurnRollback from "../models/pendingTurnRollback.model.js";
import Document from "../models/document.model.js";
import Workspace from "../models/workspace.model.js";
import Usage from "../models/usage.model.js";
import Message from "../models/message.model.js";
import Chat from "../models/chat.model.js";
import deleteDocumentVectors from "./deleteDocumentVectors.service.js";

export const LEASE_LOSS_CLEANUP_REASON = "lease_lost_during_upsert";
const DEFAULT_STALE_PROCESSING_MS = 5 * 60_000;

const buildVectorCleanupKey = (documentId) => `vector:${String(documentId)}`;

/**
 * Idempotently persists vector cleanup intent in MongoDB BEFORE deleting Document/Workspace.
 * Calling again for the same documentId re-opens the record so late Pinecone writes get reconciled
 * and upgrades any lease-loss-only reason to the latest mandatory reason.
 */
export const enqueuePendingVectorCleanup = async ({
    documentId,
    workspaceId,
    reason = "workspace_delete",
    reconcileDelayMs = 0,
    model = PendingVectorCleanup
}) => {
    if (!documentId) {
        throw new Error("documentId is required for pending vector cleanup");
    }

    const cleanupKey = buildVectorCleanupKey(documentId);
    const reconcileAfter = new Date(Date.now() + Math.max(0, reconcileDelayMs));

    return model.findOneAndUpdate(
        { cleanupKey },
        {
            $set: {
                documentId: String(documentId),
                workspaceId: String(workspaceId || "unknown"),
                status: "pending",
                reason: String(reason),
                lastError: "",
                reconcileAfter,
                processingStartedAt: null,
                lockedBy: null,
                completedAt: null
            },
            $setOnInsert: {
                cleanupKey,
                attemptCount: 0
            }
        },
        { upsert: true, returnDocument: "after" }
    );
};

export const markVectorCleanupCompleted = async ({
    documentId,
    model = PendingVectorCleanup,
    lockedBy = undefined
}) => {
    const query = { cleanupKey: buildVectorCleanupKey(documentId) };
    if (lockedBy) {
        query.lockedBy = lockedBy;
    }
    return model.findOneAndUpdate(
        query,
        {
            $set: {
                status: "completed",
                lastError: "",
                processingStartedAt: null,
                lockedBy: null,
                completedAt: new Date()
            }
        },
        { returnDocument: "after" }
    );
};

export const markVectorCleanupFailed = async ({
    documentId,
    error,
    attemptCount = 1,
    maxBackoffMs = 300_000,
    model = PendingVectorCleanup,
    lockedBy = undefined
}) => {
    const backoffMs = Math.min(
        maxBackoffMs,
        5_000 * 2 ** Math.min(Math.max(attemptCount, 1), 6)
    );
    const query = { cleanupKey: buildVectorCleanupKey(documentId) };
    if (lockedBy) {
        query.lockedBy = lockedBy;
    }
    return model.findOneAndUpdate(
        query,
        {
            $set: {
                status: "failed",
                lastError: String(error?.message || error || "Cleanup failed"),
                reconcileAfter: new Date(Date.now() + backoffMs),
                processingStartedAt: null,
                lockedBy: null
            }
        },
        { returnDocument: "after" }
    );
};

export const hasUnresolvedVectorCleanups = async ({
    workspaceId,
    model = PendingVectorCleanup
}) => {
    const count = await model.countDocuments({
        workspaceId: String(workspaceId),
        status: { $in: ["pending", "processing", "failed"] }
    });
    return count > 0;
};

/**
 * Periodically drains pending/failed vector cleanup records (plus stale `processing`
 * records left behind by crashed workers) across restarts.
 *
 * For temporary `lease_lost_during_upsert` records, checks live Document & Workspace
 * state first so valid vectors belonging to an active document in an active workspace
 * are NEVER deleted. All mandatory deletion/abort/late-write reasons always run deletion.
 */
export const processPendingVectorCleanups = async ({
    limit = 25,
    model = PendingVectorCleanup,
    docModel = Document,
    wsModel = Workspace,
    deleteVectorsFn = deleteDocumentVectors,
    maxBackoffMs = 300_000,
    staleProcessingMs = DEFAULT_STALE_PROCESSING_MS,
    workerId = `reconciler-${process.pid}-${randomUUID()}`
} = {}) => {
    let processed = 0;
    let completed = 0;
    let skippedActive = 0;
    let failed = 0;

    for (let i = 0; i < limit; i += 1) {
        const now = new Date();
        const staleCutoff = new Date(now.getTime() - staleProcessingMs);

        const record = await model.findOneAndUpdate(
            {
                $or: [
                    {
                        status: { $in: ["pending", "failed"] },
                        reconcileAfter: { $lte: now }
                    },
                    {
                        status: "processing",
                        processingStartedAt: { $lte: staleCutoff }
                    }
                ]
            },
            {
                $set: {
                    status: "processing",
                    processingStartedAt: now,
                    lockedBy: workerId
                },
                $inc: { attemptCount: 1 }
            },
            { returnDocument: "after" }
        );

        if (!record) {
            break;
        }

        processed += 1;

        try {
            // Only skip vector deletion for temporary lease-loss cleanups when BOTH
            // the document AND workspace still exist and are active (not deleting).
            if (record.reason === LEASE_LOSS_CLEANUP_REASON) {
                const doc = await docModel
                    .findById(record.documentId)
                    .select("_id workspace embeddingStatus");
                const ws = doc
                    ? await wsModel
                          .findById(doc.workspace)
                          .select("_id isDeleting")
                    : null;

                if (doc && ws && !ws.isDeleting) {
                    await markVectorCleanupCompleted({
                        documentId: record.documentId,
                        model,
                        lockedBy: workerId
                    });
                    skippedActive += 1;
                    completed += 1;
                    continue;
                }
            }

            await deleteVectorsFn(record.documentId);
            await markVectorCleanupCompleted({
                documentId: record.documentId,
                model,
                lockedBy: workerId
            });
            completed += 1;
        } catch (err) {
            failed += 1;
            console.error(
                `Vector cleanup reconciliation failed for document ${record.documentId} (attempt ${record.attemptCount}):`,
                err.message
            );
            await markVectorCleanupFailed({
                documentId: record.documentId,
                error: err,
                attemptCount: record.attemptCount,
                maxBackoffMs,
                model,
                lockedBy: workerId
            });
        }
    }

    return { processed, completed, skippedActive, failed };
};

/**
 * Persists a durable recovery record whenever a chat turn rollback fails
 * (or when recordUsage may have committed with lost acknowledgement).
 */
export const enqueuePendingTurnRollback = async ({
    turnId,
    workspaceId,
    userId,
    chatId = null,
    deleteChat = false,
    messageIds = [],
    usageId = null,
    usageIdempotencyKey = null,
    restoreLastMessageAt = null,
    lastError = "",
    model = PendingTurnRollback
}) => {
    const recoveryKey = `rollback:${String(chatId || "new")}:${String(turnId)}`;
    return model.findOneAndUpdate(
        { recoveryKey },
        {
            $set: {
                turnId: String(turnId),
                workspaceId: String(workspaceId),
                userId: String(userId),
                chatId: chatId ? String(chatId) : null,
                deleteChat: Boolean(deleteChat),
                messageIds: messageIds.filter(Boolean).map(String),
                usageId: usageId ? String(usageId) : null,
                usageIdempotencyKey: usageIdempotencyKey
                    ? String(usageIdempotencyKey)
                    : null,
                restoreLastMessageAt: restoreLastMessageAt || null,
                status: "pending",
                lastError: String(lastError || ""),
                completedAt: null
            },
            $setOnInsert: {
                recoveryKey,
                attemptCount: 0
            }
        },
        { upsert: true, returnDocument: "after" }
    );
};

export const processPendingTurnRollbacks = async ({
    limit = 25,
    rollbackModel = PendingTurnRollback,
    usageModel = Usage,
    messageModel = Message,
    chatModel = Chat
} = {}) => {
    let processed = 0;
    let completed = 0;
    let failed = 0;

    for (let i = 0; i < limit; i += 1) {
        const record = await rollbackModel.findOneAndUpdate(
            { status: "pending" },
            { $inc: { attemptCount: 1 } },
            { returnDocument: "after" }
        );

        if (!record) break;
        processed += 1;

        try {
            if (record.usageId) {
                await usageModel.deleteOne({ _id: record.usageId });
            } else if (record.usageIdempotencyKey) {
                await usageModel.deleteOne({
                    idempotencyKey: record.usageIdempotencyKey
                });
            }

            if (record.messageIds?.length > 0) {
                await messageModel.deleteMany({
                    _id: { $in: record.messageIds }
                });
            }

            if (record.deleteChat && record.chatId) {
                await chatModel.deleteOne({
                    _id: record.chatId,
                    user: record.userId
                });
            } else if (
                !record.deleteChat &&
                record.chatId &&
                record.restoreLastMessageAt
            ) {
                await chatModel.findOneAndUpdate(
                    { _id: record.chatId, user: record.userId },
                    { $set: { lastMessageAt: record.restoreLastMessageAt } }
                );
            }

            await rollbackModel.findOneAndUpdate(
                { _id: record._id },
                {
                    $set: {
                        status: "completed",
                        lastError: "",
                        completedAt: new Date()
                    }
                }
            );
            completed += 1;
        } catch (err) {
            failed += 1;
            console.error(
                `Turn rollback recovery failed for ${record.recoveryKey}:`,
                err.message
            );
            await rollbackModel
                .findOneAndUpdate(
                    { _id: record._id },
                    { $set: { lastError: String(err.message || err) } }
                )
                .catch((updateErr) => {
                    console.error(
                        `Failed updating rollback error for ${record.recoveryKey}:`,
                        updateErr.message
                    );
                });
        }
    }

    return { processed, completed, failed };
};

export const startReconciliationLoop = ({
    intervalMs = 15_000,
    runVectorCleanups = processPendingVectorCleanups,
    runTurnRollbacks = processPendingTurnRollbacks
} = {}) => {
    let inFlightPromise = null;
    let stopped = false;

    const runOnce = () => {
        if (stopped || inFlightPromise) {
            return inFlightPromise || Promise.resolve();
        }

        inFlightPromise = (async () => {
            try {
                await runVectorCleanups();
            } catch (err) {
                console.error(
                    "Vector cleanup reconciliation pass error:",
                    err.message
                );
            }

            try {
                await runTurnRollbacks();
            } catch (err) {
                console.error(
                    "Turn rollback reconciliation pass error:",
                    err.message
                );
            }
        })().finally(() => {
            inFlightPromise = null;
        });

        return inFlightPromise;
    };

    const timer = setInterval(runOnce, intervalMs);
    if (typeof timer.unref === "function") {
        timer.unref();
    }

    // Kick off once on worker startup to recover anything left from a prior crash
    runOnce();

    return {
        stop: async () => {
            stopped = true;
            clearInterval(timer);
            if (inFlightPromise) {
                await inFlightPromise;
            }
        },
        runOnce
    };
};
