
import express from "express";
import {
    askAI,
    streamAskAI,
    getWorkspaceSuggestions
} from "../controllers/ai.controller.js";
import {
    getChatMessages,
    getWorkspaceChats,
    renameChat,
    deleteChat,
    exportChat
} from "../controllers/chat.controller.js";
import { authUser } from "../middleware/auth.middleware.js";

const router = express.Router();

router.post("/ask", authUser, askAI);
router.post("/ask/stream", authUser, streamAskAI);

router.get(
    "/workspaces/:workspaceId/suggestions",
    authUser,
    getWorkspaceSuggestions
);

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

// Export a conversation (pdf | md | txt)
router.get(
    "/chats/:chatId/export",
    authUser,
    exportChat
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
