const parsePositiveInt = (rawValue, fallback) => {
    const parsed = Number.parseInt(rawValue, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const parseNonNegativeFloat = (rawValue, fallback) => {
    const parsed = Number.parseFloat(rawValue);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const ragContextConfig = {
    modelName: process.env.GROQ_CHAT_MODEL || "openai/gpt-oss-120b",
    maxInputTokens: parsePositiveInt(process.env.RAG_MAX_INPUT_TOKENS, 8000),
    maxCompletionTokens: parsePositiveInt(
        process.env.RAG_MAX_COMPLETION_TOKENS,
        1024
    ),
    systemPromptTokenReserve: parsePositiveInt(
        process.env.RAG_SYSTEM_PROMPT_TOKEN_RESERVE,
        450
    ),
    summaryTokenBudget: parsePositiveInt(
        process.env.RAG_SUMMARY_TOKEN_BUDGET,
        700
    ),
    historyTokenBudget: parsePositiveInt(
        process.env.RAG_HISTORY_TOKEN_BUDGET,
        2200
    ),
    documentContextTokenBudget: parsePositiveInt(
        process.env.RAG_DOCUMENT_CONTEXT_TOKEN_BUDGET,
        3200
    ),
    questionTokenBudget: parsePositiveInt(
        process.env.RAG_QUESTION_TOKEN_BUDGET,
        600
    ),
    maxQuestionChars: parsePositiveInt(process.env.RAG_MAX_QUESTION_CHARS, 4000),
    recentMessageLimit: parsePositiveInt(
        process.env.RAG_RECENT_MESSAGE_LIMIT,
        10
    ),
    recentWindowKeep: parsePositiveInt(
        process.env.RAG_RECENT_WINDOW_KEEP,
        6
    ),
    summaryTriggerUnsummarizedCount: parsePositiveInt(
        process.env.RAG_SUMMARY_TRIGGER_COUNT,
        12
    ),
    summaryInputTokenBudget: parsePositiveInt(
        process.env.RAG_SUMMARY_INPUT_TOKEN_BUDGET,
        4000
    ),
    summaryMaxTokens: parsePositiveInt(
        process.env.RAG_SUMMARY_MAX_TOKENS,
        500
    ),
    groqTimeoutMs: parsePositiveInt(process.env.GROQ_TIMEOUT_MS, 30000),
    chatLockTtlSeconds: parsePositiveInt(
        process.env.CHAT_LOCK_TTL_SECONDS,
        60
    ),
    retrievalTopK: parsePositiveInt(process.env.RAG_RETRIEVAL_TOP_K, 4),
    inputCostPer1MTokens: parseNonNegativeFloat(
        process.env.AI_INPUT_COST_PER_1M_TOKENS,
        0
    ),
    outputCostPer1MTokens: parseNonNegativeFloat(
        process.env.AI_OUTPUT_COST_PER_1M_TOKENS,
        0
    )
};

export default ragContextConfig;
