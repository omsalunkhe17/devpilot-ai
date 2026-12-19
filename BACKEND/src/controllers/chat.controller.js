
import mongoose from "mongoose";
import Chat from "../models/chat.model.js";
import Message from "../models/message.model.js";
import Workspace from "../models/workspace.model.js";
import {
    streamMarkdownExport,
    streamPdfExport,
    streamTextExport
} from "../services/exportChat.service.js";

// Get all chats belonging to a workspace
export const getWorkspaceChats = async (req, res) => {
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

        const chats = await Chat.find({
            user: userId,
            workspace: workspaceId
        })
            .select("_id title workspace createdAt updatedAt lastMessageAt")
            .sort({ lastMessageAt: -1, _id: -1 })
            .lean();

        return res.status(200).json({ chats });

    } catch (error) {
        console.error("Workspace chats error:", error);

        return res.status(500).json({
            message: "Failed to retrieve workspace chats"
        });
    }
};


// Get messages belonging to a particular chat
export const getChatMessages = async (req, res) => {
    try {
        const { chatId } = req.params;
        const userId = req.user.userId;

        if (!mongoose.isValidObjectId(chatId)) {
            return res.status(400).json({
                message: "Invalid chat ID"
            });
        }

        const chat = await Chat.findOne({
            _id: chatId,
            user: userId
        });

        if (!chat) {
            return res.status(404).json({
                message: "Chat not found"
            });
        }

        const limit = Math.min(
            Math.max(parseInt(req.query.limit, 10) || 20, 1),
            50
        );

        const before = req.query.before;

        const query = {
            chat: chat._id
        };

        if (before) {
            if (!mongoose.isValidObjectId(before)) {
                return res.status(400).json({
                    message: "Invalid pagination cursor"
                });
            }

            const beforeMessage = await Message.findOne({
                _id: before,
                chat: chat._id
            }).select("createdAt");

            if (!beforeMessage) {
                return res.status(400).json({
                    message: "Invalid pagination cursor"
                });
            }

            query.createdAt = {
                $lt: beforeMessage.createdAt
            };
        }

        const messages = await Message.find(query)
            .sort({ createdAt: -1, _id: -1 })
            .limit(limit + 1)
            .lean();

        const hasMore = messages.length > limit;

        if (hasMore) {
            messages.pop();
        }

        messages.reverse();

        return res.status(200).json({
            chat: {
                _id: chat._id,
                title: chat.title,
                workspace: chat.workspace,
                createdAt: chat.createdAt
            },
            messages,
            hasMore,
            nextCursor: hasMore
                ? messages[0]?._id
                : null
        });

    } catch (error) {
        console.error("Chat history error:", error);

        return res.status(500).json({
            message: "Failed to retrieve chat history"
        });
    }
};


// Rename a conversation
export const renameChat = async (req, res) => {
    try {
        const { chatId } = req.params;
        const userId = req.user.userId;
        const { title } = req.body || {};

        if (!mongoose.isValidObjectId(chatId)) {
            return res.status(400).json({
                message: "Invalid chat ID"
            });
        }

        const normalizedTitle =
            typeof title === "string"
                ? title.trim().replace(/\s+/g, " ")
                : "";

        if (!normalizedTitle) {
            return res.status(400).json({
                message: "Chat title is required"
            });
        }

        if (normalizedTitle.length > 80) {
            return res.status(400).json({
                message: "Chat title cannot exceed 80 characters"
            });
        }

        const chat = await Chat.findOne({
            _id: chatId,
            user: userId
        });

        if (!chat) {
            return res.status(404).json({
                message: "Chat not found"
            });
        }

        const workspace = await Workspace.findOne({
            _id: chat.workspace,
            owner: userId
        }).select("_id isDeleting");

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        if (workspace.isDeleting) {
            return res.status(409).json({
                message: "Cannot rename conversation while workspace deletion is in progress"
            });
        }

        if (chat.title !== normalizedTitle) {
            chat.title = normalizedTitle;
            await chat.save();
        }

        return res.status(200).json({
            message: "Chat renamed successfully",
            chat: {
                _id: chat._id,
                title: chat.title,
                workspace: chat.workspace,
                createdAt: chat.createdAt,
                updatedAt: chat.updatedAt,
                lastMessageAt: chat.lastMessageAt
            }
        });

    } catch (error) {
        console.error("Rename chat error:", error);

        return res.status(500).json({
            message: "Failed to rename chat"
        });
    }
};


// Delete a conversation and its associated messages
export const deleteChat = async (req, res) => {
    try {
        const { chatId } = req.params;
        const userId = req.user.userId;

        if (!mongoose.isValidObjectId(chatId)) {
            return res.status(400).json({
                message: "Invalid chat ID"
            });
        }

        const chat = await Chat.findOne({
            _id: chatId,
            user: userId
        });

        if (!chat) {
            return res.status(404).json({
                message: "Chat not found"
            });
        }

        await Message.deleteMany({
            chat: chat._id
        });

        await Chat.deleteOne({
            _id: chat._id,
            user: userId
        });

        return res.status(200).json({
            message: "Conversation deleted successfully",
            chatId: chat._id
        });

    } catch (error) {
        console.error("Delete chat error:", error);

        return res.status(500).json({
            message: "Failed to delete conversation"
        });
    }
};


// Export a complete conversation in md, txt, or pdf format
export const exportChat = async (req, res) => {
    try {
        const { chatId } = req.params;
        const userId = req.user.userId;
        const format = String(req.query.format || "md").toLowerCase();
        const workspaceIdFilter = req.query.workspaceId;

        if (!["md", "txt", "pdf"].includes(format)) {
            return res.status(400).json({
                message: "Unsupported export format. Use pdf, md, or txt."
            });
        }

        if (!mongoose.isValidObjectId(chatId)) {
            return res.status(400).json({
                message: "Invalid chat ID"
            });
        }

        const chat = await Chat.findOne({
            _id: chatId,
            user: userId
        })
            .select("_id title workspace")
            .lean();

        if (!chat) {
            return res.status(404).json({
                message: "Chat not found"
            });
        }

        if (
            workspaceIdFilter &&
            String(chat.workspace) !== String(workspaceIdFilter)
        ) {
            return res.status(404).json({
                message: "Chat not found"
            });
        }

        const workspace = await Workspace.findOne({
            _id: chat.workspace,
            owner: userId
        })
            .select("_id name")
            .lean();

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        const exportedAt = new Date();
        const exportParams = {
            res,
            chat,
            workspaceName: workspace.name,
            exportedAt
        };

        if (format === "pdf") {
            return await streamPdfExport(exportParams);
        }

        if (format === "txt") {
            return await streamTextExport(exportParams);
        }

        return await streamMarkdownExport(exportParams);
    } catch (error) {
        console.error("Export chat error:", error.message);

        if (!res.headersSent) {
            return res.status(500).json({
                message: "Failed to export conversation"
            });
        }

        res.end();
    }
};
