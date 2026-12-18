
import mongoose from "mongoose";

const chatSchema = new mongoose.Schema(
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

        title: {
            type: String,
            trim: true,
            default: "New Chat"
        },

        summary: {
            type: String,
            default: ""
        },

        summaryUpdatedAt: {
            type: Date,
            default: null
        },

        summaryLastMessageId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Message",
            default: null
        },

        summaryVersion: {
            type: Number,
            default: 0
        },

        lastMessageAt: {
            type: Date,
            default: Date.now
        }
    },
    {
        timestamps: true
    }
);

chatSchema.index({
    user: 1,
    workspace: 1,
    lastMessageAt: -1
});

const chatModel = mongoose.model("Chat", chatSchema);

export default chatModel;
