import { getChatSummaryQueue } from "./chatSummary.queue.js";

const removeChatSummaryJob = async (chatId) => {
    const jobId = `summarize-${String(chatId)}`;
    const job = await getChatSummaryQueue().getJob(jobId);

    if (!job) {
        return { removed: false, state: "not-found" };
    }

    const state = await job.getState();

    if (state === "active") {
        return { removed: false, state: "active" };
    }

    await job.remove();

    return { removed: true, state };
};

export default removeChatSummaryJob;
