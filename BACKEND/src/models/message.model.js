
import mongoose from "mongoose";

const messageSchema = new mongoose.Schema(
    {
        chat: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Chat",
            required: true,
            index: true
        },

        role: {
            type: String,
            enum: ["user", "assistant"],
            required: true
        },

        content: {
            type: String,
            required: true,
            trim: true
        },

        sources: [
            {
                documentId: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: "Document"
                },

                documentName: {
                    type: String
                },

                chunkIndex: {
                    type: Number
                },

                score: {
                    type: Number
                },

                sourceNumber: {
                    type: Number
                },

                pageNumber: {
                    type: Number,
                    default: null
                },

                snippet: {
                    type: String,
                    default: ""
                }
            }
        ]
    },
    {
        timestamps: true
    }
);

messageSchema.index({
    chat: 1,
    createdAt: -1,
    _id: -1
});

messageSchema.index({
    chat: 1,
    _id: -1
});

const messageModel = mongoose.model("Message", messageSchema);

export default messageModel;
