import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

import generateRAGAnswer from "../services/rag.service.js";
import Workspace from "../models/workspace.model.js";
import Chat from "../models/chat.model.js";
import Message from "../models/message.model.js";
import redisClient from "../config/redis.js";
import ragContextConfig from "../config/ragContext.config.js";
import { buildFallbackChatTitle } from "../utils/chatTitle.js";
import { enqueueChatSummary } from "../queues/chatSummary.queue.js";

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

export const askAI = async (req, res) => {
    let lock = { acquired: false, lockKey: null, lockToken: null };

    try {
        const { question, workspaceId, chatId } = req.body || {};
        const userId = req.user.userId;

        if (typeof question !== "string" || !question.trim()) {
            return res.status(400).json({
                message: "Question is required"
            });
        }

        const trimmedQuestion = question.trim();

        if (trimmedQuestion.length > ragContextConfig.maxQuestionChars) {
            return res.status(400).json({
                message: `Question cannot exceed ${ragContextConfig.maxQuestionChars} characters`
            });
        }

        if (!workspaceId || !mongoose.isValidObjectId(workspaceId)) {
            return res.status(400).json({
                message: "Valid workspace ID is required"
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

        const isNewChat = !chatId;
        let chat = null;
        let conversationHistory = [];
        let summary = "";

        if (chatId) {
            if (!mongoose.isValidObjectId(chatId)) {
                return res.status(400).json({
                    message: "Invalid chat ID"
                });
            }

            chat = await Chat.findOne({
                _id: chatId,
                user: userId,
                workspace: workspaceId
            });

            if (!chat) {
                return res.status(404).json({
                    message: "Chat not found"
                });
            }

            lock = await acquireChatLock(chat._id);

            if (!lock.acquired) {
                return res.status(409).json({
                    message: "A response is already being generated for this conversation. Please wait a moment."
                });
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

        // Generate answer (and initial title on first turn) before persisting messages
        const { generatedTitle, ...result } = await generateRAGAnswer({
            question: trimmedQuestion,
            workspaceId,
            conversationHistory,
            summary,
            includeTitle: isNewChat
        });

        if (isNewChat) {
            chat = await Chat.create({
                user: userId,
                workspace: workspaceId,
                title: generatedTitle || buildFallbackChatTitle(trimmedQuestion)
            });
        }

        // Save user message followed by assistant response in deterministic order
        await Message.create({
            chat: chat._id,
            role: "user",
            content: trimmedQuestion
        });

        await Message.create({
            chat: chat._id,
            role: "assistant",
            content: result.answer,
            sources: result.sources || []
        });

        chat.lastMessageAt = new Date();
        await chat.save();

        // Trigger rolling summary maintenance only when unsummarized message count reaches threshold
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

        return res.status(200).json({
            message: "Answer generated successfully",
            chatId: chat._id,
            chatTitle: chat.title,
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
