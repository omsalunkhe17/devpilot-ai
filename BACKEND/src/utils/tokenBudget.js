const CHARS_PER_TOKEN = 3.5;
const MESSAGE_OVERHEAD_TOKENS = 6;
const TRUNCATION_SUFFIX = "\n...[truncated]";

export const estimateTokens = (text) => {
    if (typeof text !== "string" || !text.length) {
        return 0;
    }

    return Math.ceil(text.length / CHARS_PER_TOKEN);
};

export const estimateMessageTokens = (message) => {
    if (!message || typeof message.content !== "string") {
        return 0;
    }

    return estimateTokens(message.content) + MESSAGE_OVERHEAD_TOKENS;
};

export const truncateToTokenBudget = (text, maxTokens) => {
    if (typeof text !== "string") {
        return "";
    }

    if (!maxTokens || maxTokens <= 0) {
        return "";
    }

    if (estimateTokens(text) <= maxTokens) {
        return text;
    }

    const maxChars = Math.max(
        Math.floor(maxTokens * CHARS_PER_TOKEN) - TRUNCATION_SUFFIX.length,
        40
    );

    let sliced = text.slice(0, maxChars);
    const lastSpace = sliced.lastIndexOf(" ");

    if (lastSpace > Math.floor(maxChars * 0.7)) {
        sliced = sliced.slice(0, lastSpace);
    }

    return `${sliced.trimEnd()}${TRUNCATION_SUFFIX}`;
};

/**
 * Selects the newest chronological messages that fit within maxTokens and maxMessages.
 * Input must be ordered oldest -> newest.
 */
export const fitMessagesToBudget = (
    messagesChronological = [],
    maxTokens = 2000,
    maxMessages = 10
) => {
    if (!Array.isArray(messagesChronological) || !messagesChronological.length) {
        return [];
    }

    if (maxTokens <= 0 || maxMessages <= 0) {
        return [];
    }

    const selectedReversed = [];
    let usedTokens = 0;
    const perMessageCap = Math.max(Math.floor(maxTokens * 0.6), 120);

    for (let i = messagesChronological.length - 1; i >= 0; i--) {
        if (selectedReversed.length >= maxMessages) {
            break;
        }

        const msg = messagesChronological[i];
        if (!msg || typeof msg.content !== "string" || !msg.content.trim()) {
            continue;
        }

        const content = truncateToTokenBudget(msg.content.trim(), perMessageCap);
        const msgTokens = estimateTokens(content) + MESSAGE_OVERHEAD_TOKENS;

        if (usedTokens + msgTokens > maxTokens) {
            if (selectedReversed.length === 0) {
                const remainingBudget = Math.max(
                    maxTokens - MESSAGE_OVERHEAD_TOKENS,
                    40
                );
                const fittedContent = truncateToTokenBudget(
                    msg.content.trim(),
                    remainingBudget
                );
                selectedReversed.push({
                    role: msg.role,
                    content: fittedContent
                });
            }
            break;
        }

        usedTokens += msgTokens;
        selectedReversed.push({
            role: msg.role,
            content
        });
    }

    return selectedReversed.reverse();
};

/**
 * Formats and selects retrieved document chunks within maxTokens.
 */
export const fitDocumentChunksToBudget = (
    formattedEntries = [],
    maxTokens = 3000
) => {
    if (!Array.isArray(formattedEntries) || !formattedEntries.length) {
        return [];
    }

    const selected = [];
    let usedTokens = 0;

    for (const entry of formattedEntries) {
        const serialized = JSON.stringify(entry);
        const entryTokens = estimateTokens(serialized) + 2;

        if (usedTokens + entryTokens <= maxTokens) {
            selected.push(entry);
            usedTokens += entryTokens;
            continue;
        }

        const remainingTokens = maxTokens - usedTokens;
        if (selected.length === 0 && remainingTokens > 80 && entry.text) {
            const trimmedEntry = {
                ...entry,
                text: truncateToTokenBudget(entry.text, remainingTokens - 40)
            };
            selected.push(trimmedEntry);
        }
        break;
    }

    return selected;
};
