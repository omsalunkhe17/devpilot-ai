import mongoose from "mongoose";

const documentSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    workspace: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
    },

    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    status: {
      type: String,
      enum: ["processing", "completed", "failed"],
      default: "processing",
    },

    extractedText: {
      type: String,
      default: "",
    },

    fileSize: {
      type: Number,
      default: 0,
    },

    mimeType: {
      type: String,
      default: "application/pdf",
    },

    totalPages: {
      type: Number,
      default: 0,
    },

    pages: [
      {
        pageNumber: {
          type: Number,
          required: true,
        },
        text: {
          type: String,
          default: "",
        },
      },
    ],

    embeddingStatus: {
      type: String,
      enum: ["pending", "processing", "completed", "failed"],
      default: "pending",
    },

    processingStage: {
      type: String,
      enum: ["queued", "processing", "indexing", "completed", "failed"],
      default: "queued",
    },

    processingError: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  },
);

const documentModel = mongoose.model("Document", documentSchema);

export default documentModel;
