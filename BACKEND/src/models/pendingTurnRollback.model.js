import mongoose from "mongoose";

const pendingTurnRollbackSchema = new mongoose.Schema(
    {
        recoveryKey: {
            type: String,
            required: true,
            unique: true,
            trim: true
        },

        turnId: {
            type: String,
            required: true
        },

        workspaceId: {
            type: String,
            required: true,
            index: true
        },

        userId: {
            type: String,
            required: true
        },

        chatId: {
            type: String,
            default: null
        },

        deleteChat: {
            type: Boolean,
            default: false
        },

        messageIds: {
            type: [String],
            default: []
        },

        usageId: {
            type: String,
            default: null
        },

        usageIdempotencyKey: {
            type: String,
            default: null
        },

        restoreLastMessageAt: {
            type: Date,
            default: null
        },

        status: {
            type: String,
            enum: ["pending", "completed"],
            default: "pending",
            index: true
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

        completedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true
    }
);

const PendingTurnRollback = mongoose.model(
    "PendingTurnRollback",
    pendingTurnRollbackSchema
);

export default PendingTurnRollback;
