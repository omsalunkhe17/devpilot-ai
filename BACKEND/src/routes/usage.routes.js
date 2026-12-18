import express from "express";
import { authUser } from "../middleware/auth.middleware.js";
import { getUsageSummary } from "../controllers/usage.controller.js";

const router = express.Router();

router.get("/summary", authUser, getUsageSummary);

export default router;
