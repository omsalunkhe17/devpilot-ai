import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

import generateRAGAnswer, { streamRAGAnswer } from "../services/rag.service.js";
import Workspace from "../models/workspace.model.js";
import Chat from "../models/chat.model.js";
import Message from "../models/message.model.js";
import Document from "../models/document.model.js";
import Usage from "../models/usage.model.js";
import redisClient from "../config/redis.js";
import ragContextConfig from "../config/ragContext.config.js";
import { buildFallbackChatTitle } from "../utils/chatTitle.js";
import { enqueueChatSummary } from "../queues/chatSummary.queue.js";
import {
    acquireWorkspaceStreamToken,
    createHttpError,
    releaseLockAtomic
} from "../services/redisLock.service.js";
import { recordUsage } from "../services/usage.service.js";
import { enqueuePendingTurnRollback } from "../services/vectorCleanupReconciliation.service.js";
import { getInitialWorkspaceSuggestions } from "../utils/suggestions.js";

const acquireChatLock = async (chatId) => {
    if (!chatId || !redisClient.isReady) {
        return { acquired: true, lockKey: null, lockToken: null };
    }

    const lockKey = `lock:chat:${chatId}`;
    const lockToken = randomUUID();

    try {
        const result = await redisClient.set(lockKey, lockToken, {
            NX: true,
            EX: ragContextConfig.chatLockTtlSeconds
        });

        return {
            acquired: result === "OK",
            lockKey,
            lockToken
        };
    } catch (error) {
        console.error("Chat lock acquisition error:", error.message);
        return { acquired: true, lockKey: null, lockToken: null };
    }
};

const releaseChatLock = async ({ lockKey, lockToken }) => {
    if (!lockKey || !lockToken || !redisClient.isReady) {
        return;
    }

    try {
        await releaseLockAtomic({ lockKey, lockToken });
    } catch (error) {
        console.error("Chat lock release error:", error.message);
    }
};

const sendSseEvent = (res, eventName, payload) => {
    if (res.writableEnded || res.destroyed) {
        return;
    }
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
};

export const prepareAskRequestContext = async (req) => {
    const { question, workspaceId, chatId } = req.body || {};
    const userId = req.user.userId;

    if (typeof question !== "string" || !question.trim()) {
        return {
            errorStatus: 400,
            errorMessage: "Question is required"
        };
    }

    const trimmedQuestion = question.trim();

    if (trimmedQuestion.length > ragContextConfig.maxQuestionChars) {
        return {
            errorStatus: 400,
            errorMessage: `Question cannot exceed ${ragContextConfig.maxQuestionChars} characters`
        };
    }

    if (!workspaceId || !mongoose.isValidObjectId(workspaceId)) {
        return {
            errorStatus: 400,
            errorMessage: "Valid workspace ID is required"
        };
    }

    const workspace = await Workspace.findOne({
        _id: workspaceId,
        owner: userId
    }).select("_id isDeleting");

    if (!workspace) {
        return {
            errorStatus: 404,
            errorMessage: "Workspace not found"
        };
    }

    if (workspace.isDeleting) {
        return {
            errorStatus: 409,
            errorMessage: "Workspace is currently being deleted"
        };
    }

    // Register workspace-level active stream token (fail-closed: returns 503 if Redis unavailable),
    // covering BOTH new chats without chatId and existing chats, then re-check isDeleting.
    let workspaceStream;
    try {
        workspaceStream = await acquireWorkspaceStreamToken({ workspaceId });
    } catch (streamErr) {
        return {
            errorStatus: streamErr.statusCode || 503,
            errorMessage:
                streamErr.message ||
                "Coordination service temporarily unavailable. Please try again shortly."
        };
    }

    const verifiedWorkspace = await Workspace.findOne({
        _id: workspaceId,
        owner: userId
    }).select("_id isDeleting");

    if (!verifiedWorkspace) {
        await workspaceStream.release();
        return {
            errorStatus: 404,
            errorMessage: "Workspace not found"
        };
    }

    if (verifiedWorkspace.isDeleting) {
        await workspaceStream.release();
        return {
            errorStatus: 409,
            errorMessage: "Workspace is currently being deleted"
        };
    }

    const isNewChat = !chatId;
    let chat = null;
    let conversationHistory = [];
    let summary = "";
    let lock = { acquired: true, lockKey: null, lockToken: null };

    if (chatId) {
        if (!mongoose.isValidObjectId(chatId)) {
            await workspaceStream.release();
            return {
                errorStatus: 400,
                errorMessage: "Invalid chat ID"
            };
        }

        chat = await Chat.findOne({
            _id: chatId,
            user: userId,
            workspace: workspaceId
        });

        if (!chat) {
            await workspaceStream.release();
            return {
                errorStatus: 404,
                errorMessage: "Chat not found"
            };
        }

        lock = await acquireChatLock(chat._id);

        if (!lock.acquired) {
            await workspaceStream.release();
            return {
                errorStatus: 409,
                errorMessage:
                    "A response is already being generated for this conversation. Please wait a moment."
            };
        }

        summary = chat.summary || "";

        const historyQuery = {
            chat: chat._id
        };

        if (chat.summaryLastMessageId) {
            historyQuery._id = {
                $gt: chat.summaryLastMessageId
            };
        }

        const recentMessagesDesc = await Message.find(historyQuery)
            .sort({ createdAt: -1, _id: -1 })
            .limit(ragContextConfig.recentMessageLimit)
            .select("role content createdAt")
            .lean();

        conversationHistory = recentMessagesDesc.reverse();
    }

    return {
        userId,
        workspaceId,
        trimmedQuestion,
        isNewChat,
        chat,
        conversationHistory,
        summary,
        lock,
        workspaceStream
    };
};

export const persistCompletedTurn = async ({
    userId,
    workspaceId,
    isNewChat,
    existingChat,
    trimmedQuestion,
    generatedTitle,
    answer,
    sources,
    usage,
    requestType,
    durationMs,
    deps = {}
}) => {
    const recordUsageFn = deps.recordUsage || recordUsage;
    const enqueueSummaryFn = deps.enqueueChatSummary || enqueueChatSummary;
    const enqueueRollbackFn =
        deps.enqueuePendingTurnRollback || enqueuePendingTurnRollback;

    // Recheck ownership and deletion state immediately before creating any Chat/Message
    const activeWorkspace = await Workspace.findOne({
        _id: workspaceId,
        owner: userId
    }).select("_id isDeleting");

    if (!activeWorkspace) {
        throw createHttpError(404, "Workspace not found");
    }

    if (activeWorkspace.isDeleting) {
        throw createHttpError(409, "Workspace is currently being deleted");
    }

    const turnId = randomUUID();
    const usageIdempotencyKey = usage ? `turn:${turnId}` : null;

    let chat = existingChat;
    let createdNewChat = false;
    let userMessageId = null;
    let assistantMessageId = null;
    let createdUsageId = null;
    let usageAttempted = false;
    const prevLastMessageAt = existingChat?.lastMessageAt ?? null;
    let chatSaved = false;

    const rollbackTurn = async (originalError) => {
        const rollbackFailures = [];
        const baseContext = {
            turnId,
            workspaceId: String(workspaceId),
            userId: String(userId),
            chatId: chat?._id ? String(chat._id) : null,
            userMessageId: userMessageId ? String(userMessageId) : null,
            assistantMessageId: assistantMessageId
                ? String(assistantMessageId)
                : null,
            createdUsageId: createdUsageId ? String(createdUsageId) : null,
            usageIdempotencyKey
        };

        // 1. Delete Usage record (by exact _id if returned, or by idempotencyKey if ack was lost)
        if (createdUsageId) {
            try {
                await Usage.deleteOne({ _id: createdUsageId });
            } catch (err) {
                rollbackFailures.push({
                    stage: "usage_delete_by_id",
                    error: err.message
                });
                console.error("Rollback failed [usage_delete_by_id]:", {
                    ...baseContext,
                    error: err.message
                });
            }
        } else if (usageAttempted && usageIdempotencyKey) {
            try {
                await Usage.deleteOne({ idempotencyKey: usageIdempotencyKey });
            } catch (err) {
                rollbackFailures.push({
                    stage: "usage_delete_by_key",
                    error: err.message
                });
                console.error("Rollback failed [usage_delete_by_key]:", {
                    ...baseContext,
                    error: err.message
                });
            }
        }

        // 2. Delete ONLY messages created by this failed turn (never earlier conversation messages)
        const createdMsgIds = [userMessageId, assistantMessageId].filter(
            Boolean
        );
        if (createdMsgIds.length > 0) {
            try {
                await Message.deleteMany({ _id: { $in: createdMsgIds } });
            } catch (err) {
                rollbackFailures.push({
                    stage: "messages_delete",
                    error: err.message
                });
                console.error("Rollback failed [messages_delete]:", {
                    ...baseContext,
                    error: err.message
                });
            }
        }

        // 3. Delete newly created Chat, or restore existing chat's previous lastMessageAt
        if (createdNewChat && chat?._id) {
            try {
                await Chat.deleteOne({ _id: chat._id, user: userId });
            } catch (err) {
                rollbackFailures.push({
                    stage: "chat_delete",
                    error: err.message
                });
                console.error("Rollback failed [chat_delete]:", {
                    ...baseContext,
                    error: err.message
                });
            }
        } else if (
            !createdNewChat &&
            existingChat &&
            prevLastMessageAt !== null
        ) {
            existingChat.lastMessageAt = prevLastMessageAt;
            if (chatSaved) {
                try {
                    await existingChat.save?.();
                } catch (err) {
                    rollbackFailures.push({
                        stage: "chat_restore_timestamp",
                        error: err.message
                    });
                    console.error(
                        "Rollback failed [chat_restore_timestamp]:",
                        {
                            ...baseContext,
                            error: err.message
                        }
                    );
                }
            }
        }

        // If any rollback step failed OR usage ack may have been lost after commit,
        // persist a durable recovery record so reconciliation finishes cleanup reliably.
        const usageAckUnknown = Boolean(usageAttempted && !createdUsageId);
        if (rollbackFailures.length > 0 || usageAckUnknown) {
            try {
                await enqueueRollbackFn({
                    turnId,
                    workspaceId,
                    userId,
                    chatId: chat?._id || null,
                    deleteChat: createdNewChat,
                    messageIds: createdMsgIds,
                    usageId: createdUsageId,
                    usageIdempotencyKey,
                    restoreLastMessageAt:
                        !createdNewChat && chatSaved ? prevLastMessageAt : null,
                    lastError:
                        rollbackFailures.length > 0
                            ? rollbackFailures
                                  .map((f) => `${f.stage}: ${f.error}`)
                                  .join("; ")
                            : `Usage acknowledgement uncertain; original error: ${originalError?.message || ""}`
                });
            } catch (persistRecoveryErr) {
                console.error(
                    "CRITICAL: Failed to persist PendingTurnRollback recovery record:",
                    {
                        ...baseContext,
                        recoveryError: persistRecoveryErr.message,
                        rollbackFailures
                    }
                );
            }
        }

        return rollbackFailures;
    };

    let assistantMessage;
    try {
        if (isNewChat) {
            chat = await Chat.create({
                user: userId,
                workspace: workspaceId,
                title: generatedTitle || buildFallbackChatTitle(trimmedQuestion)
            });
            createdNewChat = true;
        }

        // Double-check after Chat.create in case deletion flipped concurrently
        const postCheckWorkspace = await Workspace.findOne({
            _id: workspaceId,
            owner: userId,
            isDeleting: { $ne: true }
        }).select("_id");

        if (!postCheckWorkspace) {
            throw createHttpError(409, "Workspace is currently being deleted");
        }

        const userMessage = await Message.create({
            chat: chat._id,
            role: "user",
            content: trimmedQuestion
        });
        userMessageId = userMessage?._id || null;

        assistantMessage = await Message.create({
            chat: chat._id,
            role: "assistant",
            content: answer,
            sources: sources || []
        });
        assistantMessageId = assistantMessage?._id || null;

        chat.lastMessageAt = new Date();
        await chat.save();
        chatSaved = true;

        if (usage) {
            usageAttempted = true;
            const createdUsage = await recordUsageFn({
                userId,
                workspaceId,
                chatId: chat._id,
                messageId: assistantMessage._id,
                model: ragContextConfig.modelName,
                promptTokens: usage.promptTokens,
                completionTokens: usage.completionTokens,
                totalTokens: usage.totalTokens,
                isEstimated: usage.isEstimated,
                requestType,
                durationMs,
                status: "success",
                idempotencyKey: usageIdempotencyKey
            });
            createdUsageId = createdUsage?._id || null;
        }

        // Final check: ensure workspace did not begin deletion before reporting success
        const finalWorkspace = await Workspace.findOne({
            _id: workspaceId,
            owner: userId,
            isDeleting: { $ne: true }
        }).select("_id");

        if (!finalWorkspace) {
            throw createHttpError(409, "Workspace is currently being deleted");
        }
    } catch (persistError) {
        const rollbackFailures = await rollbackTurn(persistError);
        if (rollbackFailures.length > 0) {
            persistError.rollbackFailures = rollbackFailures;
        }
        throw persistError;
    }

    if (redisClient.isReady) {
        try {
            const countQuery = {
                chat: chat._id
            };

            if (chat.summaryLastMessageId) {
                countQuery._id = {
                    $gt: chat.summaryLastMessageId
                };
            }

            const unsummarizedCount = await Message.countDocuments(countQuery);

            if (
                unsummarizedCount >=
                ragContextConfig.summaryTriggerUnsummarizedCount
            ) {
                await enqueueSummaryFn(chat._id);
            }
        } catch (summaryQueueError) {
            console.error(
                "Chat summary enqueue error:",
                summaryQueueError.message
            );
        }
    }

    return {
        chat,
        assistantMessage
    };
};

export const askAI = async (req, res) => {
    let lock = { acquired: false, lockKey: null, lockToken: null };
    let workspaceStream = { release: async () => {} };
    const startedAt = Date.now();

    try {
        const prepared = await prepareAskRequestContext(req);

        if (prepared.errorStatus) {
            return res.status(prepared.errorStatus).json({
                message: prepared.errorMessage
            });
        }

        lock = prepared.lock;
        workspaceStream = prepared.workspaceStream || workspaceStream;

        const { generatedTitle, usage, suggestions, ...result } =
            await generateRAGAnswer({
                question: prepared.trimmedQuestion,
                workspaceId: prepared.workspaceId,
                conversationHistory: prepared.conversationHistory,
                summary: prepared.summary,
                includeTitle: prepared.isNewChat
            });

        const { chat, assistantMessage } = await persistCompletedTurn({
            userId: prepared.userId,
            workspaceId: prepared.workspaceId,
            isNewChat: prepared.isNewChat,
            existingChat: prepared.chat,
            trimmedQuestion: prepared.trimmedQuestion,
            generatedTitle,
            answer: result.answer,
            sources: result.sources,
            usage,
            requestType: "chat",
            durationMs: Date.now() - startedAt
        });

        return res.status(200).json({
            message: "Answer generated successfully",
            chatId: chat._id,
            chatTitle: chat.title,
            messageId: assistantMessage._id,
            suggestions: suggestions || [],
            usage: usage || null,
            ...result
        });
    } catch (error) {
        if (
            error.statusCode === 404 ||
            error.statusCode === 409 ||
            error.statusCode === 503
        ) {
            return res.status(error.statusCode).json({
                message: error.message
            });
        }

        console.error("AI controller error:", error.message);

        const isTimeout =
            error.name === "APIConnectionTimeoutError" ||
            /timeout/i.test(error.message || "");

        return res.status(isTimeout ? 504 : 500).json({
            message: isTimeout
                ? "AI response timed out. Please try again."
                : "Failed to generate answer"
        });
    } finally {
        await releaseChatLock(lock);
        await workspaceStream.release();
    }
};

export const streamAskAI = async (req, res) => {
    let lock = { acquired: false, lockKey: null, lockToken: null };
    let workspaceStream = { release: async () => {} };
    const startedAt = Date.now();
    const abortController = new AbortController();
    let clientAborted = false;

    const prepared = await prepareAskRequestContext(req).catch((error) => {
        console.error("Stream preparation error:", error.message);
        return {
            errorStatus: 500,
            errorMessage: "Failed to start AI stream"
        };
    });

    if (prepared.errorStatus) {
        return res.status(prepared.errorStatus).json({
            message: prepared.errorMessage
        });
    }

    lock = prepared.lock;
    workspaceStream = prepared.workspaceStream || workspaceStream;

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const onClose = () => {
        if (!res.writableEnded) {
            clientAborted = true;
            abortController.abort();
        }
    };
    res.on("close", onClose);

    try {
        sendSseEvent(res, "meta", {
            chatId: prepared.chat ? String(prepared.chat._id) : null,
            isNewChat: prepared.isNewChat
        });

        const streamed = await streamRAGAnswer({
            question: prepared.trimmedQuestion,
            workspaceId: prepared.workspaceId,
            conversationHistory: prepared.conversationHistory,
            summary: prepared.summary,
            includeTitle: prepared.isNewChat,
            signal: abortController.signal,
            onStage: (stage) => {
                if (!clientAborted) {
                    sendSseEvent(res, "status", { stage });
                }
            },
            onToken: (delta) => {
                if (!clientAborted) {
                    sendSseEvent(res, "token", { delta });
                }
            }
        });

        if (clientAborted || abortController.signal.aborted) {
            return;
        }

        const { chat, assistantMessage } = await persistCompletedTurn({
            userId: prepared.userId,
            workspaceId: prepared.workspaceId,
            isNewChat: prepared.isNewChat,
            existingChat: prepared.chat,
            trimmedQuestion: prepared.trimmedQuestion,
            generatedTitle: streamed.generatedTitle,
            answer: streamed.answer,
            sources: streamed.sources,
            usage: streamed.usage,
            requestType: "chat_stream",
            durationMs: Date.now() - startedAt
        });

        sendSseEvent(res, "done", {
            message: "Answer generated successfully",
            chatId: String(chat._id),
            chatTitle: chat.title,
            messageId: String(assistantMessage._id),
            answer: streamed.answer,
            sources: streamed.sources || [],
            suggestions: streamed.suggestions || [],
            usage: streamed.usage || null
        });
    } catch (error) {
        if (clientAborted || error?.name === "APIUserAbortError") {
            return;
        }

        console.error("Streaming AI error:", error.message);

        if (
            error.statusCode === 404 ||
            error.statusCode === 409 ||
            error.statusCode === 503
        ) {
            sendSseEvent(res, "error", {
                code: error.statusCode,
                message: error.message
            });
            return;
        }

        const isTimeout =
            error.name === "APIConnectionTimeoutError" ||
            /timeout/i.test(error.message || "");

        sendSseEvent(res, "error", {
            code: isTimeout ? 504 : 500,
            message: isTimeout
                ? "AI response timed out. Please try again."
                : "Failed to generate answer"
        });
    } finally {
        res.off("close", onClose);
        await releaseChatLock(lock);
        await workspaceStream.release();
        if (!res.writableEnded) {
            res.end();
        }
    }
};

export const getWorkspaceSuggestions = async (req, res) => {
    try {
        const { workspaceId } = req.params;
        const userId = req.user.userId;

        if (!mongoose.isValidObjectId(workspaceId)) {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        const workspace = await Workspace.findOne({
            _id: workspaceId,
            owner: userId
        }).select("_id");

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        const documents = await Document.find({
            workspace: workspaceId,
            owner: userId,
            embeddingStatus: "completed"
        })
            .select("_id name embeddingStatus")
            .sort({ createdAt: -1 })
            .lean();

        return res.status(200).json({
            suggestions: getInitialWorkspaceSuggestions(documents)
        });
    } catch (error) {
        console.error("Workspace suggestions error:", error.message);

        return res.status(500).json({
            message: "Failed to load suggested questions"
        });
    }
};
