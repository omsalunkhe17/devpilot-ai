import mongoose from "mongoose";
import Usage from "../models/usage.model.js";
import Workspace from "../models/workspace.model.js";
import ragContextConfig from "../config/ragContext.config.js";

const resolveDateCutoff = (range) => {
    const now = Date.now();

    if (range === "7d") {
        return new Date(now - 7 * 24 * 60 * 60 * 1000);
    }

    if (range === "30d") {
        return new Date(now - 30 * 24 * 60 * 60 * 1000);
    }

    return null;
};

export const getUsageSummary = async (req, res) => {
    try {
        const userId = req.user.userId;
        const range = req.query.range || "30d";
        const { workspaceId } = req.query;

        const matchStage = {
            user: new mongoose.Types.ObjectId(userId),
            status: "success"
        };

        const cutoff = resolveDateCutoff(range);
        if (cutoff) {
            matchStage.createdAt = { $gte: cutoff };
        }

        if (workspaceId) {
            if (!mongoose.isValidObjectId(workspaceId)) {
                return res.status(400).json({
                    message: "Invalid workspace ID"
                });
            }

            const workspace = await Workspace.findOne({
                _id: workspaceId,
                owner: userId
            }).select("_id");

            if (!workspace) {
                return res.status(404).json({
                    message: "Workspace not found"
                });
            }

            matchStage.workspace = new mongoose.Types.ObjectId(workspaceId);
        }

        const [totalsRows, byDayRows, byWorkspaceRows, byModelRows, userWorkspaces] =
            await Promise.all([
                Usage.aggregate([
                    { $match: matchStage },
                    {
                        $group: {
                            _id: null,
                            totalRequests: { $sum: 1 },
                            totalPromptTokens: { $sum: "$promptTokens" },
                            totalCompletionTokens: { $sum: "$completionTokens" },
                            totalTokens: { $sum: "$totalTokens" },
                            estimatedCostUsd: { $sum: "$estimatedCostUsd" },
                            estimatedRequestCount: {
                                $sum: { $cond: ["$isEstimated", 1, 0] }
                            },
                            avgDurationMs: { $avg: "$durationMs" }
                        }
                    }
                ]),
                Usage.aggregate([
                    { $match: matchStage },
                    {
                        $group: {
                            _id: {
                                $dateToString: {
                                    format: "%Y-%m-%d",
                                    date: "$createdAt"
                                }
                            },
                            requests: { $sum: 1 },
                            promptTokens: { $sum: "$promptTokens" },
                            completionTokens: { $sum: "$completionTokens" },
                            totalTokens: { $sum: "$totalTokens" }
                        }
                    },
                    { $sort: { _id: 1 } }
                ]),
                Usage.aggregate([
                    { $match: matchStage },
                    {
                        $group: {
                            _id: "$workspace",
                            requests: { $sum: 1 },
                            promptTokens: { $sum: "$promptTokens" },
                            completionTokens: { $sum: "$completionTokens" },
                            totalTokens: { $sum: "$totalTokens" },
                            estimatedCostUsd: { $sum: "$estimatedCostUsd" }
                        }
                    },
                    { $sort: { totalTokens: -1 } }
                ]),
                Usage.aggregate([
                    { $match: matchStage },
                    {
                        $group: {
                            _id: "$model",
                            requests: { $sum: 1 },
                            promptTokens: { $sum: "$promptTokens" },
                            completionTokens: { $sum: "$completionTokens" },
                            totalTokens: { $sum: "$totalTokens" },
                            estimatedCostUsd: { $sum: "$estimatedCostUsd" }
                        }
                    },
                    { $sort: { totalTokens: -1 } }
                ]),
                Workspace.find({ owner: userId }).select("_id name").lean()
            ]);

        const workspaceNameMap = new Map(
            userWorkspaces.map((ws) => [String(ws._id), ws.name])
        );

        const totals = totalsRows[0] || {
            totalRequests: 0,
            totalPromptTokens: 0,
            totalCompletionTokens: 0,
            totalTokens: 0,
            estimatedCostUsd: 0,
            estimatedRequestCount: 0,
            avgDurationMs: 0
        };

        return res.status(200).json({
            range,
            pricingConfigured:
                ragContextConfig.inputCostPer1MTokens > 0 ||
                ragContextConfig.outputCostPer1MTokens > 0,
            pricingRates: {
                inputCostPer1MTokens: ragContextConfig.inputCostPer1MTokens,
                outputCostPer1MTokens: ragContextConfig.outputCostPer1MTokens
            },
            totals: {
                totalRequests: totals.totalRequests,
                totalPromptTokens: totals.totalPromptTokens,
                totalCompletionTokens: totals.totalCompletionTokens,
                totalTokens: totals.totalTokens,
                estimatedCostUsd: Number(
                    (totals.estimatedCostUsd || 0).toFixed(6)
                ),
                estimatedRequestCount: totals.estimatedRequestCount,
                avgDurationMs: Math.round(totals.avgDurationMs || 0)
            },
            byDay: byDayRows.map((row) => ({
                date: row._id,
                requests: row.requests,
                promptTokens: row.promptTokens,
                completionTokens: row.completionTokens,
                totalTokens: row.totalTokens
            })),
            byWorkspace: byWorkspaceRows.map((row) => ({
                workspaceId: String(row._id),
                workspaceName:
                    workspaceNameMap.get(String(row._id)) ||
                    "Deleted workspace",
                requests: row.requests,
                promptTokens: row.promptTokens,
                completionTokens: row.completionTokens,
                totalTokens: row.totalTokens,
                estimatedCostUsd: Number(
                    (row.estimatedCostUsd || 0).toFixed(6)
                )
            })),
            byModel: byModelRows.map((row) => ({
                model: row._id,
                requests: row.requests,
                promptTokens: row.promptTokens,
                completionTokens: row.completionTokens,
                totalTokens: row.totalTokens,
                estimatedCostUsd: Number(
                    (row.estimatedCostUsd || 0).toFixed(6)
                )
            })),
            workspaces: userWorkspaces
        });
    } catch (error) {
        console.error("Usage summary error:", error.message);

        return res.status(500).json({
            message: "Failed to load usage metrics"
        });
    }
};
