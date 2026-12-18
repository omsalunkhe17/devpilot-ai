import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

import generateRAGAnswer, { streamRAGAnswer } from "../services/rag.service.js";
import Workspace from "../models/workspace.model.js";
import Chat from "../models/chat.model.js";
import Message from "../models/message.model.js";
import Document from "../models/document.model.js";
import redisClient from "../config/redis.js";
import ragContextConfig from "../config/ragContext.config.js";
import { buildFallbackChatTitle } from "../utils/chatTitle.js";
import { enqueueChatSummary } from "../queues/chatSummary.queue.js";
import { recordUsage } from "../services/usage.service.js";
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
        const currentValue = await redisClient.get(lockKey);
        if (currentValue === lockToken) {
            await redisClient.del(lockKey);
        }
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

const prepareAskRequestContext = async (req) => {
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
    }).select("_id");

    if (!workspace) {
        return {
            errorStatus: 404,
            errorMessage: "Workspace not found"
        };
    }

    const isNewChat = !chatId;
    let chat = null;
    let conversationHistory = [];
    let summary = "";
    let lock = { acquired: true, lockKey: null, lockToken: null };

    if (chatId) {
        if (!mongoose.isValidObjectId(chatId)) {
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
            return {
                errorStatus: 404,
                errorMessage: "Chat not found"
            };
        }

        lock = await acquireChatLock(chat._id);

        if (!lock.acquired) {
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
        lock
    };
};

const persistCompletedTurn = async ({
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
    durationMs
}) => {
    let chat = existingChat;

    if (isNewChat) {
        chat = await Chat.create({
            user: userId,
            workspace: workspaceId,
            title: generatedTitle || buildFallbackChatTitle(trimmedQuestion)
        });
    }

    await Message.create({
        chat: chat._id,
        role: "user",
        content: trimmedQuestion
    });

    const assistantMessage = await Message.create({
        chat: chat._id,
        role: "assistant",
        content: answer,
        sources: sources || []
    });

    chat.lastMessageAt = new Date();
    await chat.save();

    if (usage) {
        await recordUsage({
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
            status: "success"
        });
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
                await enqueueChatSummary(chat._id);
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
    const startedAt = Date.now();

    try {
        const prepared = await prepareAskRequestContext(req);

        if (prepared.errorStatus) {
            return res.status(prepared.errorStatus).json({
                message: prepared.errorMessage
            });
        }

        lock = prepared.lock;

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
    }
};

export const streamAskAI = async (req, res) => {
    let lock = { acquired: false, lockKey: null, lockToken: null };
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
