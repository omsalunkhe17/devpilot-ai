import pdfParse from "pdf-parse/lib/pdf-parse.js";

const extractPageText = async (pageData) => {
    const textContent = await pageData.getTextContent({
        normalizeWhitespace: false,
        disableCombineTextItems: false
    });

    let lastY;
    let text = "";

    for (const item of textContent.items) {
        if (lastY === item.transform[5] || !lastY) {
            text += item.str;
        } else {
            text += "\n" + item.str;
        }
        lastY = item.transform[5];
    }

    return text;
};

export const classifyPdfError = (error) => {
    const raw = `${error?.name || ""} ${error?.message || ""}`.toLowerCase();

    if (
        raw.includes("password") ||
        raw.includes("encrypted") ||
        raw.includes("need a password")
    ) {
        return "Password-protected PDFs are not supported. Please remove password protection and try again.";
    }

    if (
        raw.includes("invalid pdf") ||
        raw.includes("unexpected end") ||
        raw.includes("bad xref") ||
        raw.includes("corrupt") ||
        raw.includes("stream must have data")
    ) {
        return "Invalid or corrupted PDF file. Please upload a valid PDF.";
    }

    return "Could not read this PDF file. Please verify the file and try again.";
};

export const sanitizeProcessingError = (error) => {
    const raw = String(error?.message || "").toLowerCase();

    if (!raw) {
        return "Document indexing failed. Please try again.";
    }

    if (raw.includes("no extracted text") || raw.includes("no readable text")) {
        return "No readable text was found in this document.";
    }

    if (raw.includes("rate limit") || raw.includes("quota") || raw.includes("429")) {
        return "Embedding service rate limit reached. Please retry in a few moments.";
    }

    if (raw.includes("pinecone") || raw.includes("vector")) {
        return "Vector storage temporarily failed while indexing. Please retry.";
    }

    if (raw.includes("embedding") || raw.includes("gemini")) {
        return "Embedding generation failed. Please retry.";
    }

    if (raw.includes("timeout") || raw.includes("network") || raw.includes("econn")) {
        return "Indexing timed out due to a temporary network issue. Please retry.";
    }

    return "Document indexing failed. Please retry.";
};

export const extractPdfContent = async (buffer) => {
    const pages = [];

    const pdfData = await pdfParse(buffer, {
        pagerender: async (pageData) => {
            const pageText = (await extractPageText(pageData)).trim();
            pages.push({
                pageNumber: pageData.pageNumber || pages.length + 1,
                text: pageText
            });
            return pageText;
        }
    });

    const nonEmptyPages = pages
        .filter((page) => page.text.length > 0)
        .sort((a, b) => a.pageNumber - b.pageNumber);

    const extractedText = (
        nonEmptyPages.map((page) => page.text).join("\n\n") ||
        pdfData.text ||
        ""
    ).trim();

    return {
        extractedText,
        pages: nonEmptyPages,
        totalPages: pdfData.numpages || nonEmptyPages.length
    };
};
