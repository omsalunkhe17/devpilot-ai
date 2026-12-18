
import splitTextIntoChunks from "../utils/textSplitter.js";
import generateEmbedding from "./embedding.service.js";

const generateDocumentEmbeddings = async (input) => {
    const pages =
        input && typeof input === "object" && Array.isArray(input.pages)
            ? input.pages
            : [];

    const text =
        typeof input === "string" ? input : input?.extractedText || "";

    const chunkEntries = [];

    if (pages.length > 0) {
        for (const page of pages) {
            if (!page?.text || !page.text.trim()) {
                continue;
            }

            const pageChunks = await splitTextIntoChunks(page.text.trim());
            for (const chunkText of pageChunks) {
                chunkEntries.push({
                    pageNumber: Number.isInteger(page.pageNumber)
                        ? page.pageNumber
                        : null,
                    text: chunkText
                });
            }
        }
    }

    if (chunkEntries.length === 0) {
        if (!text || !text.trim()) {
            throw new Error("Document text is required");
        }

        const chunks = await splitTextIntoChunks(text.trim());
        for (const chunkText of chunks) {
            chunkEntries.push({
                pageNumber: null,
                text: chunkText
            });
        }
    }

    const embeddedChunks = [];

    for (let i = 0; i < chunkEntries.length; i++) {
        const embedding = await generateEmbedding(chunkEntries[i].text);

        embeddedChunks.push({
            chunkIndex: i,
            pageNumber: chunkEntries[i].pageNumber,
            text: chunkEntries[i].text,
            embedding
        });
    }

    return embeddedChunks;
};

export default generateDocumentEmbeddings;
