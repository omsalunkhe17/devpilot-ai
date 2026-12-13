
import express from "express";
import { askAI } from "../controllers/ai.controller.js";
import {
    getChatMessages,
    getWorkspaceChats,
    renameChat,
    deleteChat
} from "../controllers/chat.controller.js";
import { authUser } from "../middleware/auth.middleware.js";

const router = express.Router();

router.post("/ask", authUser, askAI);

// Get all chats in a workspace
router.get(
    "/workspaces/:workspaceId/chats",
    authUser,
    getWorkspaceChats
);

// Get messages from a particular chat
router.get(
    "/chats/:chatId/messages",
    authUser,
    getChatMessages
);

// Rename a conversation
router.patch(
    "/chats/:chatId",
    authUser,
    renameChat
);

// Delete a conversation
router.delete(
    "/chats/:chatId",
    authUser,
    deleteChat
);

export default router;
