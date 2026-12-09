
import generateRAGAnswer from "../services/rag.service.js";
import Workspace from "../models/workspace.model.js";

export const askAI = async (req, res) => {
    try {
        const { question, workspaceId } = req.body;

        // Validate required fields
        if (!question || !question.trim()) {
            return res.status(400).json({
                message: "Question is required"
            });
        }

        if (!workspaceId) {
            return res.status(400).json({
                message: "Workspace ID is required"
            });
        }

        // Verify workspace exists and belongs to logged-in user
        const workspace = await Workspace.findOne({
            _id: workspaceId,
            owner: req.user.userId
        });

        if (!workspace) {
            return res.status(404).json({
                message: "Workspace not found"
            });
        }

        // Generate RAG response
        const result = await generateRAGAnswer({
            question,
            workspaceId
        });

        return res.status(200).json({
            message: "Answer generated successfully",
            ...result
        });

    } catch (error) {
        console.error("AI controller error:", error);

        return res.status(500).json({
            message: "Failed to generate answer"
        });
    }
};
