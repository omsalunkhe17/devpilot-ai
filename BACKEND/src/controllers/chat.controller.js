
import mongoose from "mongoose";
import Chat from "../models/chat.model.js";
import Message from "../models/message.model.js";
import Workspace from "../models/workspace.model.js";

// Get all chats belonging to a workspace
export const getWorkspaceChats = async (req, res) => {
    try {
        const { workspaceId } = req.params;
        const userId = req.user.userId;

        // Validate workspace ID
        if (!mongoose.isValidObjectId(workspaceId)) {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        // Verify workspace ownership
        const workspace = await Workspace.findOne({
            _id: workspaceId,
            owner: userId
        }).select("_id");

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        // Fetch chats belonging to this user and workspace
        const chats = await Chat.find({
            user: userId,
            workspace: workspaceId
        })
            .select("_id title workspace createdAt updatedAt lastMessageAt")
            .sort({ lastMessageAt: -1, _id: -1 })
            .lean();

        return res.status(200).json({
            chats
        });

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
