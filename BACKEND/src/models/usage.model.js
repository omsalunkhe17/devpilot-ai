import mongoose from "mongoose";

const usageSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true
        },

        workspace: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Workspace",
            required: true,
            index: true
        },

        chat: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Chat",
            default: null
        },

        message: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Message",
            default: null
        },

        model: {
            type: String,
            required: true,
            trim: true
        },

        promptTokens: {
            type: Number,
            default: 0,
            min: 0
        },

        completionTokens: {
            type: Number,
            default: 0,
            min: 0
        },

        totalTokens: {
            type: Number,
            default: 0,
            min: 0
        },

        isEstimated: {
            type: Boolean,
            default: false
        },

        requestType: {
            type: String,
            enum: ["chat", "chat_stream", "summary", "embedding"],
            required: true
        },

        durationMs: {
            type: Number,
            default: 0,
            min: 0
        },

        status: {
            type: String,
            enum: ["success", "failed"],
            default: "success"
        },

        estimatedCostUsd: {
            type: Number,
            default: 0,
            min: 0
        },

        idempotencyKey: {
            type: String,
            trim: true
        }
    },
    {
        timestamps: true
    }
);

usageSchema.index({ user: 1, createdAt: -1 });
usageSchema.index({ workspace: 1, createdAt: -1 });
usageSchema.index({ user: 1, requestType: 1, createdAt: -1 });
usageSchema.index(
    { idempotencyKey: 1 },
    {
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: "string" } }
    }
);

const usageModel = mongoose.model("Usage", usageSchema);

export default usageModel;
