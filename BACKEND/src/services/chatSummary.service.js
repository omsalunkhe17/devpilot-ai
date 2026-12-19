import Chat from "../models/chat.model.js";
import Message from "../models/message.model.js";
import Workspace from "../models/workspace.model.js";
import ragContextConfig from "../config/ragContext.config.js";
import { summarizeConversationWithUsage } from "./groq.service.js";
import { recordUsage } from "./usage.service.js";

export const processChatSummaryJob = async (chatId) => {
    const chat = await Chat.findById(chatId)
        .select("_id user workspace summary summaryLastMessageId summaryVersion")
        .lean();

    if (!chat) {
        return {
            skipped: true,
            reason: "Chat not found"
        };
    }

    const workspace = await Workspace.findById(chat.workspace)
        .select("_id isDeleting")
        .lean();

    if (!workspace || workspace.isDeleting) {
        return {
            skipped: true,
            reason: "Workspace deleted or deletion in progress"
        };
    }

    const query = {
        chat: chat._id
    };

    if (chat.summaryLastMessageId) {
        query._id = {
            $gt: chat.summaryLastMessageId
        };
    }

    const unsummarizedMessages = await Message.find(query)
        .sort({ _id: 1 })
        .select("_id role content createdAt")
        .lean();

    if (
        unsummarizedMessages.length <
        ragContextConfig.summaryTriggerUnsummarizedCount
    ) {
        return {
            skipped: true,
            reason: "Below summarization threshold"
        };
    }

    const keepCount = Math.min(
        ragContextConfig.recentWindowKeep,
        unsummarizedMessages.length - 1
    );

    if (keepCount < 0) {
        return {
            skipped: true,
            reason: "No older messages to summarize"
        };
    }

    const messagesToSummarize = unsummarizedMessages.slice(
        0,
        unsummarizedMessages.length - keepCount
    );

    if (!messagesToSummarize.length) {
        return {
            skipped: true,
            reason: "No older messages to summarize"
        };
    }

    const { summary: updatedSummary, usage } =
        await summarizeConversationWithUsage({
            existingSummary: chat.summary || "",
            messagesToSummarize
        });

    if (!updatedSummary || !updatedSummary.trim()) {
        throw new Error("Generated summary was empty");
    }

    const lastSummarizedMessage =
        messagesToSummarize[messagesToSummarize.length - 1];

    const updatedChat = await Chat.findOneAndUpdate(
        {
            _id: chat._id,
            summaryVersion: chat.summaryVersion ?? 0
        },
        {
            $set: {
                summary: updatedSummary.trim(),
                summaryLastMessageId: lastSummarizedMessage._id,
                summaryUpdatedAt: new Date()
            },
            $inc: {
                summaryVersion: 1
            }
        },
        {
            returnDocument: "after"
        }
    );

    if (!updatedChat) {
        return {
            skipped: true,
            reason: "Concurrent summary update detected"
        };
    }

    await recordUsage({
        userId: chat.user,
        workspaceId: chat.workspace,
        chatId: chat._id,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        isEstimated: usage.isEstimated,
        requestType: "summary",
        status: "success"
    });

    return {
        skipped: false,
        chatId: String(chat._id),
        summarizedCount: messagesToSummarize.length,
        summaryVersion: updatedChat.summaryVersion
    };
};
