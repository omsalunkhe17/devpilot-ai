const cleanDocumentLabel = (name = "") => {
    return String(name)
        .replace(/\.pdf$/i, "")
        .replace(/[_-]+/g, " ")
        .trim()
        .slice(0, 40);
};

export const getInitialWorkspaceSuggestions = (documents = []) => {
    const indexedDocs = documents.filter(
        (doc) => doc && doc.embeddingStatus === "completed"
    );

    if (!indexedDocs.length) {
        return [];
    }

    const suggestions = [
        "Summarize the uploaded documents",
        "What are the most important concepts?",
        "Explain the key topics in simple language",
        "What are the main takeaways?"
    ];

    if (indexedDocs.length >= 2) {
        suggestions.push("Compare related concepts across documents");
    } else {
        const label = cleanDocumentLabel(indexedDocs[0].name);
        if (label) {
            suggestions.push(`Find important definitions in ${label}`);
        }
    }

    return suggestions.slice(0, 5);
};

const extractTopicPhrase = (question = "") => {
    const cleaned = String(question)
        .trim()
        .replace(/[?!.]+$/g, "")
        .replace(
            /^(?:what\s+(?:is|are)\s+|explain\s+|how\s+(?:does|do|to)\s+|summarize\s+|describe\s+|tell\s+me\s+about\s+)/i,
            ""
        )
        .trim();

    if (!cleaned || cleaned.split(/\s+/).length > 6) {
        return "";
    }

    return cleaned;
};

export const getContextualSuggestions = ({
    question = "",
    answer = "",
    sources = []
}) => {
    const trimmedAnswer = String(answer || "").trim();

    if (
        !trimmedAnswer ||
        /couldn't find relevant information/i.test(trimmedAnswer)
    ) {
        return [
            "Summarize what topics are covered in the uploaded documents",
            "List the main sections from the uploaded documents"
        ];
    }

    const suggestions = [];
    const topic = extractTopicPhrase(question);

    if (/1\.|2\.|•|- |\n- /m.test(trimmedAnswer)) {
        suggestions.push("Explain the key points in more detail");
        suggestions.push("Give me a practical example");
    } else if (topic) {
        suggestions.push(`What are the main features of ${topic}?`);
        suggestions.push(`How does ${topic} work in practice?`);
    } else {
        suggestions.push("What are its main features?");
        suggestions.push("How does it work?");
    }

    if (sources.length > 0) {
        suggestions.push("What are the main advantages or trade-offs mentioned?");
        if (sources.length > 1) {
            suggestions.push("Compare the details across the cited sources");
        } else {
            suggestions.push("Summarize this in 3 concise bullet points");
        }
    } else {
        suggestions.push("Summarize this in simpler terms");
    }

    return [...new Set(suggestions)].slice(0, 4);
};
