const MAX_TITLE_WORDS = 7;
const MAX_TITLE_LENGTH = 80;

const LOWERCASE_CONNECTORS = new Set([
    "a",
    "an",
    "and",
    "as",
    "at",
    "by",
    "for",
    "from",
    "in",
    "into",
    "of",
    "on",
    "or",
    "the",
    "to",
    "with"
]);

const LEADING_FILLER_PATTERNS = [
    /^(?:can|could|would|will)\s+you\s+(?:please\s+)?/i,
    /^please\s+/i,
    /^(?:tell\s+me\s+(?:about|how|what|why)\s+|tell\s+me\s+)/i,
    /^explain\s+(?:to\s+me\s+)?(?:how\s+|what\s+|why\s+)?/i,
    /^how\s+(?:does|do|is|are|can|to)\s+/i,
    /^what\s+(?:is|are|does|do)\s+(?:the\s+)?/i,
    /^why\s+(?:does|do|is|are)\s+/i,
    /^(?:describe|summarize|give\s+an?\s+overview\s+of)\s+/i
];

const TRAILING_FILLER_PATTERN = /\s+(?:work|works|mean|means|used\s+for)$/i;

const formatTitleWord = (word, index) => {
    if (!word) return "";

    // Preserve acronyms (JWT, RAG) and camelCase/PascalCase identifiers (useEffect, MongoDB)
    if (/[A-Z]/.test(word.slice(1)) || /^[A-Z0-9]{2,}$/.test(word)) {
        return word;
    }

    const lower = word.toLowerCase();

    if (index > 0 && LOWERCASE_CONNECTORS.has(lower)) {
        return lower;
    }

    return lower.charAt(0).toUpperCase() + lower.slice(1);
};

export const sanitizeChatTitle = (rawTitle) => {
    if (typeof rawTitle !== "string") {
        return "";
    }

    let cleaned = rawTitle
        .replace(/[*_`#"]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^'+|'+$/g, "")
        .replace(/[.!?:;,\-]+$/g, "")
        .trim();

    if (!cleaned) {
        return "";
    }

    const words = cleaned.split(" ").slice(0, MAX_TITLE_WORDS);
    cleaned = words.join(" ").trim();

    if (cleaned.length > MAX_TITLE_LENGTH) {
        cleaned = cleaned.slice(0, MAX_TITLE_LENGTH).trim();
    }

    return cleaned;
};

export const buildFallbackChatTitle = (question) => {
    if (typeof question !== "string" || !question.trim()) {
        return "New Chat";
    }

    let candidate = question
        .trim()
        .replace(/\s+/g, " ")
        .replace(/[?!.]+$/g, "")
        .trim();

    for (const pattern of LEADING_FILLER_PATTERNS) {
        candidate = candidate.replace(pattern, "").trim();
    }

    candidate = candidate.replace(TRAILING_FILLER_PATTERN, "").trim();

    if (!candidate) {
        candidate = question
            .trim()
            .replace(/\s+/g, " ")
            .replace(/[?!.]+$/g, "")
            .trim();
    }

    const words = candidate
        .split(" ")
        .filter(Boolean)
        .slice(0, MAX_TITLE_WORDS)
        .map((word, index) => formatTitleWord(word, index));

    const title = sanitizeChatTitle(words.join(" "));

    return title || "New Chat";
};

export const extractTitleAndAnswer = (rawResponse) => {
    if (typeof rawResponse !== "string") {
        return {
            title: null,
            answer: ""
        };
    }

    const trimmed = rawResponse.trim();
    const match = trimmed.match(
        /^TITLE:\s*(.+?)(?:\r?\n\s*\r?\n|\r?\n)([\s\S]*)$/i
    );

    if (!match) {
        return {
            title: null,
            answer: trimmed
        };
    }

    const parsedTitle = sanitizeChatTitle(match[1]);
    const parsedAnswer = match[2].replace(/^---\s*\r?\n/, "").trim();

    if (!parsedAnswer) {
        return {
            title: null,
            answer: trimmed
        };
    }

    return {
        title: parsedTitle || null,
        answer: parsedAnswer
    };
};
