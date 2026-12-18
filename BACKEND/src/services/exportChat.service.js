import PDFDocument from "pdfkit";
import Message from "../models/message.model.js";

const EXPORT_BATCH_SIZE = 50;

export const sanitizeExportFilename = (title = "conversation") => {
    const cleaned = String(title || "conversation")
        .replace(/[^a-zA-Z0-9-_ ]+/g, "")
        .trim()
        .replace(/\s+/g, "-")
        .slice(0, 50);

    return cleaned || "conversation";
};

const formatExportTimestamp = (dateValue) => {
    if (!dateValue) return "";
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) return "";
    return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
};

const formatSourceLine = (source) => {
    const docName = source.documentName || "Document";
    const pageInfo = Number.isInteger(source.pageNumber)
        ? `, Page ${source.pageNumber}`
        : "";
    return `[Source ${source.sourceNumber}] ${docName}${pageInfo}`;
};

async function* iterateChatMessages(chatId) {
    let lastId = null;

    while (true) {
        const query = { chat: chatId };
        if (lastId) {
            query._id = { $gt: lastId };
        }

        const batch = await Message.find(query)
            .sort({ _id: 1 })
            .limit(EXPORT_BATCH_SIZE)
            .select("role content sources createdAt")
            .lean();

        if (!batch.length) {
            break;
        }

        for (const msg of batch) {
            yield msg;
        }

        lastId = batch[batch.length - 1]._id;

        if (batch.length < EXPORT_BATCH_SIZE) {
            break;
        }
    }
}

export const streamMarkdownExport = async ({
    res,
    chat,
    workspaceName,
    exportedAt
}) => {
    const fileBase = sanitizeExportFilename(chat.title);

    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader(
        "Content-Disposition",
        `attachment; filename="${fileBase}.md"`
    );

    res.write(`# ${chat.title || "Conversation"}\n\n`);
    res.write(`- **Workspace:** ${workspaceName}\n`);
    res.write(`- **Exported:** ${formatExportTimestamp(exportedAt)}\n\n`);
    res.write(`---\n\n`);

    let hasMessages = false;

    for await (const msg of iterateChatMessages(chat._id)) {
        hasMessages = true;
        const speaker = msg.role === "user" ? "User" : "Assistant";
        const ts = formatExportTimestamp(msg.createdAt);

        res.write(`## ${speaker}${ts ? ` (${ts})` : ""}\n\n`);
        res.write(`${msg.content || ""}\n\n`);

        if (msg.role === "assistant" && msg.sources?.length > 0) {
            res.write(`### Sources\n\n`);
            for (const source of msg.sources) {
                res.write(`- ${formatSourceLine(source)}\n`);
            }
            res.write(`\n`);
        }
    }

    if (!hasMessages) {
        res.write(`_No messages in this conversation._\n`);
    }

    res.end();
};

export const streamTextExport = async ({
    res,
    chat,
    workspaceName,
    exportedAt
}) => {
    const fileBase = sanitizeExportFilename(chat.title);

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader(
        "Content-Disposition",
        `attachment; filename="${fileBase}.txt"`
    );

    res.write(`${chat.title || "Conversation"}\n`);
    res.write(`${"=".repeat(60)}\n`);
    res.write(`Workspace: ${workspaceName}\n`);
    res.write(`Exported: ${formatExportTimestamp(exportedAt)}\n\n`);

    let hasMessages = false;

    for await (const msg of iterateChatMessages(chat._id)) {
        hasMessages = true;
        const speaker = msg.role === "user" ? "User" : "Assistant";
        const ts = formatExportTimestamp(msg.createdAt);

        res.write(`${speaker}${ts ? ` [${ts}]` : ""}:\n`);
        res.write(`${msg.content || ""}\n`);

        if (msg.role === "assistant" && msg.sources?.length > 0) {
            res.write(`Sources:\n`);
            for (const source of msg.sources) {
                res.write(`  - ${formatSourceLine(source)}\n`);
            }
        }

        res.write(`\n${"-".repeat(40)}\n\n`);
    }

    if (!hasMessages) {
        res.write("No messages in this conversation.\n");
    }

    res.end();
};

const renderContentSegments = (doc, content = "") => {
    const parts = String(content).split(/(```[\s\S]*?```)/g);

    for (const part of parts) {
        if (!part) continue;

        if (part.startsWith("```") && part.endsWith("```")) {
            const codeBody = part
                .replace(/^```[^\n]*\r?\n?/, "")
                .replace(/\r?\n?```$/, "");

            if (doc.y > doc.page.height - 110) {
                doc.addPage();
            }

            doc.moveDown(0.3);
            doc.font("Courier")
                .fontSize(9)
                .fillColor("#1f2937")
                .text(codeBody, {
                    indent: 14,
                    lineGap: 2
                });
            doc.moveDown(0.4);
        } else {
            const trimmed = part.trim();
            if (!trimmed) continue;

            doc.font("Helvetica")
                .fontSize(10.5)
                .fillColor("#18181b")
                .text(trimmed, {
                    lineGap: 3
                });
            doc.moveDown(0.3);
        }
    }
};

export const streamPdfExport = async ({
    res,
    chat,
    workspaceName,
    exportedAt
}) => {
    const fileBase = sanitizeExportFilename(chat.title);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
        "Content-Disposition",
        `attachment; filename="${fileBase}.pdf"`
    );

    const doc = new PDFDocument({
        margin: 50,
        size: "A4",
        bufferPages: true
    });

    doc.pipe(res);

    doc.font("Helvetica-Bold")
        .fontSize(18)
        .fillColor("#4c1d95")
        .text(chat.title || "Conversation");

    doc.moveDown(0.3);
    doc.font("Helvetica")
        .fontSize(9.5)
        .fillColor("#52525b")
        .text(
            `Workspace: ${workspaceName}   |   Exported: ${formatExportTimestamp(exportedAt)}`
        );

    doc.moveDown(0.6);
    doc.moveTo(50, doc.y)
        .lineTo(doc.page.width - 50, doc.y)
        .strokeColor("#d4d4d8")
        .stroke();
    doc.moveDown(0.8);

    let hasMessages = false;

    for await (const msg of iterateChatMessages(chat._id)) {
        hasMessages = true;

        // Avoid splitting role heading from the start of its content
        if (doc.y > doc.page.height - 140) {
            doc.addPage();
        }

        const speaker = msg.role === "user" ? "User" : "DevPilot AI";
        const ts = formatExportTimestamp(msg.createdAt);

        doc.font("Helvetica-Bold")
            .fontSize(11)
            .fillColor(msg.role === "user" ? "#5b21b6" : "#111827")
            .text(`${speaker}${ts ? `  (${ts})` : ""}`);

        doc.moveDown(0.25);
        renderContentSegments(doc, msg.content || "");

        if (msg.role === "assistant" && msg.sources?.length > 0) {
            if (doc.y > doc.page.height - 90) {
                doc.addPage();
            }

            doc.font("Helvetica-Bold")
                .fontSize(9.5)
                .fillColor("#3f3f46")
                .text("Sources");

            for (const source of msg.sources) {
                doc.font("Helvetica")
                    .fontSize(9)
                    .fillColor("#52525b")
                    .text(`• ${formatSourceLine(source)}`, {
                        indent: 10
                    });
            }
            doc.moveDown(0.4);
        }

        doc.moveDown(0.5);
    }

    if (!hasMessages) {
        doc.font("Helvetica-Oblique")
            .fontSize(10.5)
            .fillColor("#71717a")
            .text("No messages in this conversation.");
    }

    const pageRange = doc.bufferedPageRange();
    for (let i = pageRange.start; i < pageRange.start + pageRange.count; i++) {
        doc.switchToPage(i);
        doc.font("Helvetica")
            .fontSize(8.5)
            .fillColor("#71717a")
            .text(
                `Page ${i + 1} of ${pageRange.count}`,
                50,
                doc.page.height - 35,
                {
                    width: doc.page.width - 100,
                    align: "center",
                    lineBreak: false
                }
            );
    }

    doc.end();
};
