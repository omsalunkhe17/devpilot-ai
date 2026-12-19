import { getDocumentQueue } from "./document.queue.js";

const removeDocumentJob = async (documentId) => {
    const jobId = `index-${String(documentId)}`;

    const job = await getDocumentQueue().getJob(jobId);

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

export default removeDocumentJob;