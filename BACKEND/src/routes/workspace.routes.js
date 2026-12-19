import express from "express";

import {
    createWorkspace,
    getWorkspaces,
    getWorkspaceById,
    updateWorkspace,
    deleteWorkspace
} from "../controllers/workspace.controller.js";

import { authUser } from "../middleware/auth.middleware.js";

const router = express.Router();

// Create a workspace
router.post("/", authUser, createWorkspace);

// Get all workspaces belonging to the logged-in user
router.get("/", authUser, getWorkspaces);

// Get one specific workspace
router.get("/:workspaceId", authUser, getWorkspaceById);

// Rename / update a workspace
router.patch("/:workspaceId", authUser, updateWorkspace);

// Delete a workspace and all associated documents, vectors, chats, and messages
router.delete("/:workspaceId", authUser, deleteWorkspace);

export default router;
