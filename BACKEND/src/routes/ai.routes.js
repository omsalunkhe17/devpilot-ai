import express from "express";
import { askAI } from "../controllers/ai.controller.js";
import {authUser} from "../middleware/auth.middleware.js";

const router = express.Router();

router.post("/ask", authUser, askAI);

export default router;
