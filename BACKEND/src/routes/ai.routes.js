
import express from "express";
import { askAI } from "../controllers/ai.controller.js";
import { getChatMessages } from "../controllers/chat.controller.js";
import { authUser } from "../middleware/auth.middleware.js";

const router = express.Router();

router.post("/ask", authUser, askAI);

router.get("/chats/:chatId/messages", authUser, getChatMessages);

export default router;
