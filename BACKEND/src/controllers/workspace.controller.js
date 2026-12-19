import mongoose from "mongoose";
import workspaceModel from "../models/workspace.model.js";
import { deleteWorkspaceCascade } from "../services/workspaceCleanup.service.js";

// Create a new workspace
export const createWorkspace = async (req, res) => {
    try {
        const { name, description = "" } = req.body;

        // Validate workspace name
        if (typeof name !== "string" || !name.trim()) {
            return res.status(400).json({
                message: "Workspace name is required"
            });
        }

        const workspace = await workspaceModel.create({
            name: name.trim(),
            description,
            owner: req.user.userId
        });

        return res.status(201).json({
            message: "Workspace created successfully",
            workspace
        });
    } catch (error) {
        return res.status(500).json({
            message: "Failed to create workspace"
        });
    }
};

// Get workspaces belonging to the logged-in user
export const getWorkspaces = async (req, res) => {
    try {
        const workspaces = await workspaceModel
            .find({ owner: req.user.userId })
            .sort({ createdAt: -1 });

        return res.status(200).json({
            workspaces
        });
    } catch (error) {
        return res.status(500).json({
            message: "Failed to fetch workspaces"
        });
    }
};


export const getWorkspaceById = async (req, res) => {
    try {
        const { workspaceId } = req.params;

        const workspace = await workspaceModel.findOne({
            _id: workspaceId,
            owner: req.user.userId
        });

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        return res.status(200).json({
            workspace
        });
    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        return res.status(500).json({
            message: "Failed to fetch workspace"
        });
    }
};

// Rename / update a workspace belonging to the logged-in user
export const updateWorkspace = async (req, res) => {
    try {
        const { workspaceId } = req.params;
        const { name, description } = req.body || {};

        if (!mongoose.isValidObjectId(workspaceId)) {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        const trimmedName =
            typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";

        if (!trimmedName) {
            return res.status(400).json({
                message: "Workspace name is required"
            });
        }

        if (trimmedName.length > 100) {
            return res.status(400).json({
                message: "Workspace name cannot exceed 100 characters"
            });
        }

        const updates = { name: trimmedName };

        if (typeof description === "string") {
            if (description.trim().length > 500) {
                return res.status(400).json({
                    message: "Description cannot exceed 500 characters"
                });
            }
            updates.description = description.trim();
        }

        const existing = await workspaceModel.findOne({
            _id: workspaceId,
            owner: req.user.userId
        });

        if (!existing) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        if (existing.isDeleting) {
            return res.status(409).json({
                message: "Cannot rename workspace while deletion is in progress"
            });
        }

        const workspace = await workspaceModel.findOneAndUpdate(
            {
                _id: workspaceId,
                owner: req.user.userId,
                isDeleting: { $ne: true }
            },
            { $set: updates },
            { returnDocument: "after" }
        );

        if (!workspace) {
            return res.status(409).json({
                message: "Cannot rename workspace while deletion is in progress"
            });
        }

        return res.status(200).json({
            message: "Workspace updated successfully",
            workspace
        });
    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        console.error("Update workspace error:", error.message);

        return res.status(500).json({
            message: "Failed to update workspace"
        });
    }
};

// Delete a workspace and all owned dependent data (Usage records preserved)
export const deleteWorkspace = async (req, res) => {
    try {
        const { workspaceId } = req.params;

        if (!mongoose.isValidObjectId(workspaceId)) {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        const result = await deleteWorkspaceCascade({
            workspaceId,
            userId: req.user.userId
        });

        return res.status(200).json({
            message:
                "Workspace, documents, vectors, and conversations deleted successfully",
            ...result
        });
    } catch (error) {
        if (error.name === "CastError") {
            return res.status(400).json({
                message: "Invalid workspace ID"
            });
        }

        if (error.statusCode === 404 || error.statusCode === 409) {
            return res.status(error.statusCode).json({
                message: error.message
            });
        }

        console.error("Delete workspace error:", error.message);

        return res.status(500).json({
            message:
                "Failed to complete workspace deletion. Please retry to finish cleanup."
        });
    }
};
