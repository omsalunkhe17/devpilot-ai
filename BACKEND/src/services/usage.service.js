import Usage from "../models/usage.model.js";
import ragContextConfig from "../config/ragContext.config.js";

export const calculateEstimatedCostUsd = ({
    promptTokens = 0,
    completionTokens = 0
}) => {
    const inputCost =
        (promptTokens / 1_000_000) * ragContextConfig.inputCostPer1MTokens;
    const outputCost =
        (completionTokens / 1_000_000) * ragContextConfig.outputCostPer1MTokens;

    return Number((inputCost + outputCost).toFixed(6));
};

export const normalizeUsageMetrics = ({
    providerUsage = null,
    estimatedPromptTokens = 0,
    estimatedCompletionTokens = 0
}) => {
    const hasProviderPrompt =
        typeof providerUsage?.prompt_tokens === "number" &&
        providerUsage.prompt_tokens >= 0;
    const hasProviderCompletion =
        typeof providerUsage?.completion_tokens === "number" &&
        providerUsage.completion_tokens >= 0;

    if (hasProviderPrompt && hasProviderCompletion) {
        const promptTokens = providerUsage.prompt_tokens;
        const completionTokens = providerUsage.completion_tokens;
        const totalTokens =
            typeof providerUsage.total_tokens === "number" &&
            providerUsage.total_tokens >= 0
                ? providerUsage.total_tokens
                : promptTokens + completionTokens;

        return {
            promptTokens,
            completionTokens,
            totalTokens,
            isEstimated: false,
            estimatedCostUsd: calculateEstimatedCostUsd({
                promptTokens,
                completionTokens
            })
        };
    }

    const promptTokens = Math.max(0, Math.round(estimatedPromptTokens));
    const completionTokens = Math.max(0, Math.round(estimatedCompletionTokens));

    return {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
        isEstimated: true,
        estimatedCostUsd: calculateEstimatedCostUsd({
            promptTokens,
            completionTokens
        })
    };
};

export const recordUsage = async ({
    userId,
    workspaceId,
    chatId = null,
    messageId = null,
    model = ragContextConfig.modelName,
    promptTokens = 0,
    completionTokens = 0,
    totalTokens = 0,
    isEstimated = false,
    requestType = "chat",
    durationMs = 0,
    status = "success",
    idempotencyKey = undefined
}) => {
    try {
        if (!userId || !workspaceId) {
            return null;
        }

        if (status === "failed" && promptTokens === 0 && completionTokens === 0) {
            return null;
        }

        const safePrompt = Math.max(0, Math.round(promptTokens));
        const safeCompletion = Math.max(0, Math.round(completionTokens));
        const safeTotal =
            totalTokens > 0
                ? Math.round(totalTokens)
                : safePrompt + safeCompletion;

        const payload = {
            user: userId,
            workspace: workspaceId,
            chat: chatId,
            message: messageId,
            model,
            promptTokens: safePrompt,
            completionTokens: safeCompletion,
            totalTokens: safeTotal,
            isEstimated: Boolean(isEstimated),
            requestType,
            durationMs: Math.max(0, Math.round(durationMs)),
            status,
            estimatedCostUsd: calculateEstimatedCostUsd({
                promptTokens: safePrompt,
                completionTokens: safeCompletion
            }),
            ...(idempotencyKey ? { idempotencyKey: String(idempotencyKey) } : {})
        };

        try {
            return await Usage.create(payload);
        } catch (createErr) {
            // Idempotent retry: if duplicate key, return the already-committed record
            if (createErr?.code === 11000 && idempotencyKey) {
                return await Usage.findOne({
                    idempotencyKey: String(idempotencyKey)
                });
            }
            throw createErr;
        }
    } catch (error) {
        console.error("Failed to record usage metrics:", error.message);
        return null;
    }
};
