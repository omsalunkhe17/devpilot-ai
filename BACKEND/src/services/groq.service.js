
import Groq from "groq-sdk";

const generateAnswer = async ({ question, context }) => {
    if (!question || !question.trim()) {
        throw new Error("Question is required");
    }

    if (!context || !context.trim()) {
        throw new Error("Context is required");
    }

    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
        throw new Error("GROQ_API_KEY is missing from .env");
    }

    const groq = new Groq({ apiKey });

    const completion = await groq.chat.completions.create({
        model: "openai/gpt-oss-120b",
        messages: [
            {
                role: "system",
                content: `You are DevPilot AI, a document-based assistant.
Answer the user's question using only the supplied context.
If the context does not contain the answer, clearly say that
the uploaded documents do not provide enough information.
Do not invent facts.`
            },
            {
                role: "user",
                content: `Context:
${context}

Question:
${question}`
            }
        ],
        temperature: 0.2,
        max_completion_tokens: 1024
    });

    return completion.choices[0]?.message?.content || "";
};

export default generateAnswer;
