import redisClient from "../config/redis.js";
import Workspace from "../models/workspace.model.js";
import Document from "../models/document.model.js";
import Chat from "../models/chat.model.js";
import Message from "../models/message.model.js";
import deleteDocumentVectors from "./deleteDocumentVectors.service.js";
import removeDocumentJob from "../queues/removeDocumentJob.js";
import removeChatSummaryJob from "../queues/removeChatSummaryJob.js";
import { getDocumentQueue } from "../queues/document.queue.js";
import {
    acquireRenewableLock,
    createHttpError,
    hasActiveWorkspaceIndexing,
    hasActiveWorkspaceStreams
} from "./redisLock.service.js";
import {
    enqueuePendingVectorCleanup,
    hasUnresolvedVectorCleanups,
    markVectorCleanupCompleted,
    markVectorCleanupFailed
} from "./vectorCleanupReconciliation.service.js";

const DELETE_LOCK_TTL_SECONDS = 120;
const DELETE_LOCK_RENEW_MS = 30_000;

/**
 * Safely deletes a workspace and all owned dependent data:
 *  - Fails closed (503) when Redis is unavailable so concurrency checks cannot be bypassed
 *  - Acquires renewable Redis lock (atomic Lua compare-and-expire / compare-and-delete)
 *  - Marks workspace isDeleting = true to block new uploads, indexing, renames, and chats
 *  - Rejects with 409 if any document indexing job, workspace AI stream (including new chats),
 *    or per-chat stream lock is active
 *  - Verifies lock ownership before each destructive step and stops safely if lost
 *  - Removes queued BullMQ indexing & summarization jobs
 *  - Deletes Pinecone vectors for every document in the workspace (idempotent)
 *  - Deletes MongoDB Messages, Chats, Documents, and finally Workspace
 *  - Preserves historical Usage records (displayed as "Deleted workspace")
 */
export const deleteWorkspaceCascade = async ({
    workspaceId,
    userId,
    deps = {}
}) => {
    const client = deps.redisClient || redisClient;
    const ttlSeconds = deps.lockTtlSeconds ?? DELETE_LOCK_TTL_SECONDS;
    const renewIntervalMs = deps.lockRenewIntervalMs ?? DELETE_LOCK_RENEW_MS;

    const getDocJobState =
        deps.getDocJobState ||
        (async (documentId) => {
            const job = await getDocumentQueue().getJob(
                `index-${String(documentId)}`
            );
            return job ? job.getState() : "not-found";
        });
    const removeDocJobFn = deps.removeDocumentJob || removeDocumentJob;
    const removeSummaryJobFn =
        deps.removeChatSummaryJob || removeChatSummaryJob;
    const deleteVectorsFn =
        deps.deleteDocumentVectors || deleteDocumentVectors;
    const isChatLockActive =
        deps.isChatLockActive ||
        (async (chatId) => {
            if (!client?.isReady) {
                throw createHttpError(
                    503,
                    "Coordination service temporarily unavailable. Please try again shortly."
                );
            }
            const value = await client.get(`lock:chat:${String(chatId)}`);
            return Boolean(value);
        });
    const checkWorkspaceStreams =
        deps.hasActiveWorkspaceStreams ||
        ((wsId) => hasActiveWorkspaceStreams({ workspaceId: wsId, client }));
    const checkWorkspaceIndexing =
        deps.hasActiveWorkspaceIndexing ||
        ((wsId) => hasActiveWorkspaceIndexing({ workspaceId: wsId, client }));
    const enqueueCleanupFn =
        deps.enqueuePendingVectorCleanup || enqueuePendingVectorCleanup;
    const markCleanupCompletedFn =
        deps.markVectorCleanupCompleted || markVectorCleanupCompleted;
    const markCleanupFailedFn =
        deps.markVectorCleanupFailed || markVectorCleanupFailed;
    const checkUnresolvedCleanups =
        deps.hasUnresolvedVectorCleanups || hasUnresolvedVectorCleanups;

    // Fail closed if Redis is disconnected (cannot guarantee exclusive delete or active stream checks)
    if (!client?.isReady) {
        throw createHttpError(
            503,
            "Deletion service temporarily unavailable because Redis is disconnected. Please try again shortly."
        );
    }

    const workspace = await Workspace.findOne({
        _id: workspaceId,
        owner: userId
    }).select("_id name isDeleting");

    if (!workspace) {
        throw createHttpError(404, "Workspace not found");
    }

    const lockKey = `lock:workspace:delete:${String(workspaceId)}`;
    const deleteLock = await acquireRenewableLock({
        lockKey,
        ttlSeconds,
        renewIntervalMs,
        failClosed: true,
        client
    });

    if (!deleteLock.acquired) {
        throw createHttpError(
            409,
            "Workspace deletion is already in progress. Please wait a moment."
        );
    }

    const wasAlreadyDeleting = Boolean(workspace.isDeleting);
    let markedDeleting = wasAlreadyDeleting;
    let destructiveStarted = wasAlreadyDeleting;

    try {
        deleteLock.assertHeld();

        // Atomically mark workspace as deleting to block concurrent uploads/chats/indexing
        if (!wasAlreadyDeleting) {
            await Workspace.findOneAndUpdate(
                { _id: workspace._id, owner: userId },
                {
                    $set: {
                        isDeleting: true,
                        deletionStartedAt: new Date()
                    }
                }
            );
            markedDeleting = true;
        }

        const [docs, chats] = await Promise.all([
            Document.find({ workspace: workspace._id, owner: userId })
                .select("_id")
                .lean(),
            Chat.find({ workspace: workspace._id, user: userId })
                .select("_id")
                .lean()
        ]);

        const documentIds = docs.map((d) => d._id);
        const chatIds = chats.map((c) => c._id);

        // 1. Guard against any actively running document indexing job OR worker lease
        for (const docId of documentIds) {
            deleteLock.assertHeld();
            const state = await getDocJobState(docId);
            if (state === "active") {
                throw createHttpError(
                    409,
                    "Cannot delete workspace while a document is actively indexing. Please wait and try again."
                );
            }
        }

        deleteLock.assertHeld();
        const indexingLeaseActive = await checkWorkspaceIndexing(workspace._id);
        if (indexingLeaseActive) {
            throw createHttpError(
                409,
                "Cannot delete workspace while a document is actively indexing. Please wait and try again."
            );
        }

        // 2. Guard against any active workspace-level AI stream (including new chats with no chatId yet)
        deleteLock.assertHeld();
        const workspaceStreamActive = await checkWorkspaceStreams(workspace._id);
        if (workspaceStreamActive) {
            throw createHttpError(
                409,
                "Cannot delete workspace while an AI response is being generated. Please stop generation or wait and try again."
            );
        }

        // 3. Guard against any active per-chat stream lock
        for (const chatId of chatIds) {
            deleteLock.assertHeld();
            const active = await isChatLockActive(chatId);
            if (active) {
                throw createHttpError(
                    409,
                    "Cannot delete workspace while an AI response is being generated. Please stop generation or wait and try again."
                );
            }
        }

        // 4. Remove non-active BullMQ document indexing jobs
        for (const docId of documentIds) {
            deleteLock.assertHeld();
            const removal = await removeDocJobFn(docId);
            if (removal?.state === "active") {
                throw createHttpError(
                    409,
                    "Cannot delete workspace while a document is actively indexing. Please wait and try again."
                );
            }
            if (
                removal?.removed &&
                removal.state !== "completed" &&
                removal.state !== "failed"
            ) {
                destructiveStarted = true;
            }
        }

        // 5. Remove non-active BullMQ chat summarization jobs (best-effort; worker also guards)
        for (const chatId of chatIds) {
            deleteLock.assertHeld();
            try {
                await removeSummaryJobFn(chatId);
            } catch (summaryErr) {
                console.error(
                    `Failed to remove summary job for chat ${chatId}:`,
                    summaryErr.message
                );
            }
        }

        // From here forward, destructive vector/DB cleanup starts; keep isDeleting = true
        // on partial failure so new writes stay blocked and deletion can be safely retried.
        deleteLock.assertHeld();
        destructiveStarted = true;

        // 6. Persist durable PendingVectorCleanup intent BEFORE deleting vectors or DB records
        for (const docId of documentIds) {
            deleteLock.assertHeld();
            await enqueueCleanupFn({
                documentId: docId,
                workspaceId: workspace._id,
                reason: "workspace_delete"
            });
        }

        // Delete Pinecone vectors for every document; only mark completed after confirmation
        for (const docId of documentIds) {
            deleteLock.assertHeld();
            try {
                await deleteVectorsFn(docId);
                await markCleanupCompletedFn({ documentId: docId });
            } catch (vecErr) {
                await markCleanupFailedFn({
                    documentId: docId,
                    error: vecErr
                }).catch((markErr) => {
                    console.error(
                        `Failed to persist vector cleanup error for doc ${docId}:`,
                        markErr.message
                    );
                });
                throw vecErr;
            }
        }

        // Do not delete Documents or Workspace while any cleanup record remains unresolved
        const stillUnresolved = await checkUnresolvedCleanups({
            workspaceId: workspace._id
        });
        if (stillUnresolved) {
            throw createHttpError(
                503,
                "Workspace vector cleanup is still pending. Please retry deletion shortly."
            );
        }

        // 7. Re-verify lock ownership before deleting MongoDB records
        deleteLock.assertHeld();

        const messageDeleteResult =
            chatIds.length > 0
                ? await Message.deleteMany({ chat: { $in: chatIds } })
                : { deletedCount: 0 };

        deleteLock.assertHeld();

        const chatDeleteResult = await Chat.deleteMany({
            workspace: workspace._id,
            user: userId
        });

        deleteLock.assertHeld();

        const docDeleteResult = await Document.deleteMany({
            workspace: workspace._id,
            owner: userId
        });

        deleteLock.assertHeld();

        // 8. Delete workspace itself (historical Usage records intentionally preserved)
        await Workspace.deleteOne({
            _id: workspace._id,
            owner: userId
        });

        return {
            workspaceId: String(workspace._id),
            deletedCounts: {
                documents: docDeleteResult?.deletedCount ?? documentIds.length,
                chats: chatDeleteResult?.deletedCount ?? chatIds.length,
                messages: messageDeleteResult?.deletedCount ?? 0
            }
        };
    } catch (error) {
        // Roll back isDeleting only if we stopped before any destructive step
        // (and this wasn't already a retry of a partially deleted workspace).
        if (
            markedDeleting &&
            !destructiveStarted &&
            !wasAlreadyDeleting &&
            !deleteLock.lost
        ) {
            try {
                await Workspace.findOneAndUpdate(
                    { _id: workspace._id, owner: userId },
                    {
                        $set: {
                            isDeleting: false,
                            deletionStartedAt: null
                        }
                    }
                );
            } catch (rollbackErr) {
                console.error(
                    "Failed to roll back workspace isDeleting flag:",
                    rollbackErr.message
                );
            }
        }

        throw error;
    } finally {
        await deleteLock.release();
    }
};
