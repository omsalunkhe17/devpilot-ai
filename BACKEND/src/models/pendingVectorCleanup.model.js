import mongoose from "mongoose";

const pendingVectorCleanupSchema = new mongoose.Schema(
    {
        cleanupKey: {
            type: String,
            required: true,
            unique: true,
            trim: true
        },

        documentId: {
            type: String,
            required: true,
            index: true
        },

        workspaceId: {
            type: String,
            required: true,
            index: true
        },

        status: {
            type: String,
            enum: ["pending", "processing", "completed", "failed"],
            default: "pending",
            index: true
        },

        reason: {
            type: String,
            default: ""
        },

        attemptCount: {
            type: Number,
            default: 0,
            min: 0
        },

        lastError: {
            type: String,
            default: ""
        },

        reconcileAfter: {
            type: Date,
            default: Date.now
        },

        processingStartedAt: {
            type: Date,
            default: null
        },

        lockedBy: {
            type: String,
            default: null
        },

        completedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true
    }
);

pendingVectorCleanupSchema.index({ status: 1, reconcileAfter: 1 });
pendingVectorCleanupSchema.index({ status: 1, processingStartedAt: 1 });

const PendingVectorCleanup = mongoose.model(
    "PendingVectorCleanup",
    pendingVectorCleanupSchema
);

export default PendingVectorCleanup;
