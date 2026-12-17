
import generateRAGAnswer from "../services/rag.service.js";
import Workspace from "../models/workspace.model.js";
import Chat from "../models/chat.model.js";
import Message from "../models/message.model.js";
import mongoose from "mongoose";
import { buildFallbackChatTitle } from "../utils/chatTitle.js";

export const askAI = async (req, res) => {
    try {
        const { question, workspaceId, chatId } = req.body;
        const userId = req.user.userId;

        // Validate question
        if (!question || typeof question !== "string" || !question.trim()) {
            return res.status(400).json({
                message: "Question is required"
            });
        }

        // Validate workspace ID
        if (!workspaceId || !mongoose.isValidObjectId(workspaceId)) {
            return res.status(400).json({
                message: "Valid workspace ID is required"
            });
        }

        // Verify workspace ownership
        const workspace = await Workspace.findOne({
            _id: workspaceId,
            owner: userId
        });

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        let chat;
        const isNewChat = !chatId;

        // Existing conversation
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
        } else {
            // Create new conversation with safe fallback title
            chat = await Chat.create({
                user: userId,
                workspace: workspaceId,
                title: buildFallbackChatTitle(question)
            });
        }

        // Save user message
        await Message.create({
            chat: chat._id,
            role: "user",
            content: question.trim()
        });

        // Generate RAG answer (and title only on initial chat creation)
        const { generatedTitle, ...result } = await generateRAGAnswer({
            question: question.trim(),
            workspaceId,
            includeTitle: isNewChat
        });

        if (isNewChat && generatedTitle) {
            chat.title = generatedTitle;
        }

        // Save assistant response and source references
        await Message.create({
            chat: chat._id,
            role: "assistant",
            content: result.answer,
            sources: result.sources || []
        });

        // Update chat activity
        chat.lastMessageAt = new Date();
        await chat.save();

        return res.status(200).json({
            message: "Answer generated successfully",
            chatId: chat._id,
            chatTitle: chat.title,
            ...result
        });

    } catch (error) {
        console.error("AI controller error:", error);

        return res.status(500).json({
            message: "Failed to generate answer"
        });
    }
};
