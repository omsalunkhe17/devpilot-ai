import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

process.env.JWT_TOKEN = "test-jwt-secret";
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.GROQ_API_KEY = "test-groq-secret-key";
process.env.PINECONE_API_KEY = "test-pinecone-key";
process.env.PINECONE_INDEX_HOST = "https://pinecone-test.invalid";

const backendRoot = path.resolve("BACKEND");
const importBackend = (relPath) =>
    import(pathToFileURL(path.join(backendRoot, relPath)).href);

const { default: express } = await importBackend(
    "node_modules/express/index.js"
);
const { default: cookieParser } = await importBackend(
    "node_modules/cookie-parser/index.js"
);
const { default: jwt } = await importBackend(
    "node_modules/jsonwebtoken/index.js"
);
const { default: mongoose } = await importBackend(
    "node_modules/mongoose/index.js"
);

const { default: redisClient } = await importBackend("src/config/redis.js");
const { default: ragContextConfig } = await importBackend(
    "src/config/ragContext.config.js"
);
const {
    estimateTokens,
    truncateToTokenBudget,
    fitMessagesToBudget,
    fitDocumentChunksToBudget
} = await importBackend("src/utils/tokenBudget.js");
const { default: userModel } = await importBackend("src/models/user.model.js");
const { default: workspaceModel } = await importBackend(
    "src/models/workspace.model.js"
);
const { default: documentModel } = await importBackend(
    "src/models/document.model.js"
);
const { default: chatModel } = await importBackend("src/models/chat.model.js");
const { default: messageModel } = await importBackend(
    "src/models/message.model.js"
);
const { default: usageModel } = await importBackend("src/models/usage.model.js");
const { default: knowledgeIndex } = await importBackend(
    "src/services/pinecone.service.js"
);
const { processChatSummaryJob } = await importBackend(
    "src/services/chatSummary.service.js"
);
const { default: aiRouter } = await importBackend("src/routes/ai.routes.js");

// ---- In-memory stores & mocks ----
const redisKv = new Map();
const redisHashes = new Map();
Object.defineProperty(redisClient, "isReady", {
    get: () => true,
    configurable: true
});
redisClient.get = async (k) => (redisKv.has(k) ? redisKv.get(k) : null);
redisClient.set = async (k, v, opts = {}) => {
    if (opts?.NX && redisKv.has(k)) return null;
    redisKv.set(k, String(v));
    return "OK";
};
redisClient.del = async (k) => {
    redisKv.delete(k);
    redisHashes.delete(k);
    return 1;
};
redisClient.hGetAll = async (k) => {
    const m = redisHashes.get(k);
    return m ? Object.fromEntries(m.entries()) : {};
};
redisClient.hDel = async (k, fields) => {
    const m = redisHashes.get(k);
    if (!m) return 0;
    const list = Array.isArray(fields) ? fields : [fields];
    let removed = 0;
    for (const f of list) {
        if (m.delete(String(f))) removed += 1;
    }
    if (m.size === 0) redisHashes.delete(k);
    return removed;
};
redisClient.eval = async (script, { keys, arguments: args }) => {
    const key = keys[0];
    if (script.includes('redis.call("hset"')) {
        if (!redisHashes.has(key)) redisHashes.set(key, new Map());
        redisHashes.get(key).set(String(args[0]), String(args[1]));
        return 1;
    }
    if (script.includes('redis.call("del"')) {
        if (redisKv.get(key) === args[0]) {
            redisKv.delete(key);
            return 1;
        }
        return 0;
    }
    if (script.includes('redis.call("expire"')) {
        return redisKv.get(key) === args[0] ? 1 : 0;
    }
    return 0;
};

const users = [];
const workspaces = [];
const documents = [];
const chats = [];
const messages = [];

const makeSortableQuery = (items) => {
    let result = [...items];
    const queryObj = {
        sort(spec) {
            const keys = Object.entries(spec);
            result.sort((a, b) => {
                for (const [field, dir] of keys) {
                    const av =
                        field === "_id"
                            ? String(a._id)
                            : a[field] instanceof Date
                              ? a[field].getTime()
                              : a[field];
                    const bv =
                        field === "_id"
                            ? String(b._id)
                            : b[field] instanceof Date
                              ? b[field].getTime()
                              : b[field];
                    if (av < bv) return dir === -1 ? 1 : -1;
                    if (av > bv) return dir === -1 ? -1 : 1;
                }
                return 0;
            });
            return queryObj;
        },
        limit(n) {
            result = result.slice(0, n);
            return queryObj;
        },
        select() {
            return queryObj;
        },
        lean: async () => result.map((item) => ({ ...item })),
        then: (resolve, reject) =>
            Promise.resolve(result).then(resolve, reject)
    };
    return queryObj;
};

userModel.findById = (id) => ({
    select() {
        const u = users.find((x) => String(x._id) === String(id)) || null;
        return {
            lean: async () => (u ? { ...u } : null),
            then: (resolve, reject) => Promise.resolve(u).then(resolve, reject)
        };
    }
});

workspaceModel.findOne = ({ _id, owner }) => {
    const match =
        workspaces.find(
            (w) =>
                String(w._id) === String(_id) &&
                String(w.owner) === String(owner)
        ) || null;
    return {
        select: async () => match,
        then: (resolve, reject) => Promise.resolve(match).then(resolve, reject)
    };
};

workspaceModel.findById = (id) => {
    const match = workspaces.find((w) => String(w._id) === String(id)) || null;
    return {
        select: () => ({
            lean: async () => (match ? { ...match } : null),
            then: (resolve, reject) => Promise.resolve(match).then(resolve, reject)
        }),
        lean: async () => (match ? { ...match } : null),
        then: (resolve, reject) => Promise.resolve(match).then(resolve, reject)
    };
};

documentModel.find = ({ _id, workspace }) => ({
    select: async () => {
        const ids = (_id?.$in || []).map(String);
        return documents.filter(
            (d) =>
                ids.includes(String(d._id)) &&
                String(d.workspace) === String(workspace)
        );
    }
});

chatModel.create = async ({ user, workspace, title }) => {
    const now = new Date();
    const doc = {
        _id: new mongoose.Types.ObjectId(),
        user,
        workspace,
        title,
        summary: "",
        summaryUpdatedAt: null,
        summaryLastMessageId: null,
        summaryVersion: 0,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
        async save() {
            this.updatedAt = new Date();
            return this;
        }
    };
    chats.push(doc);
    return doc;
};

chatModel.findOne = async (filter) => {
    return (
        chats.find(
            (c) =>
                (!filter._id || String(c._id) === String(filter._id)) &&
                (!filter.user || String(c.user) === String(filter.user)) &&
                (!filter.workspace ||
                    String(c.workspace) === String(filter.workspace))
        ) || null
    );
};

chatModel.findById = (id) => ({
    select() {
        const c = chats.find((x) => String(x._id) === String(id)) || null;
        return {
            lean: async () => (c ? { ...c } : null)
        };
    }
});

chatModel.find = ({ user, workspace }) =>
    makeSortableQuery(
        chats.filter(
            (c) =>
                String(c.user) === String(user) &&
                String(c.workspace) === String(workspace)
        )
    );

chatModel.findOneAndUpdate = async (filter, update) => {
    const idx = chats.findIndex(
        (c) =>
            String(c._id) === String(filter._id) &&
            (filter.summaryVersion === undefined ||
                c.summaryVersion === filter.summaryVersion)
    );
    if (idx === -1) return null;
    Object.assign(chats[idx], update.$set || {});
    if (update.$inc?.summaryVersion) {
        chats[idx].summaryVersion += update.$inc.summaryVersion;
    }
    return chats[idx];
};

chatModel.deleteOne = async ({ _id, user }) => {
    const idx = chats.findIndex(
        (c) =>
            String(c._id) === String(_id) &&
            String(c.user) === String(user)
    );
    if (idx !== -1) chats.splice(idx, 1);
    return { deletedCount: idx !== -1 ? 1 : 0 };
};

let messageSeqTime = 1700000000000;
messageModel.create = async ({ chat, role, content, sources = [] }) => {
    messageSeqTime += 1000;
    const now = new Date(messageSeqTime);
    const doc = {
        _id: new mongoose.Types.ObjectId(),
        chat,
        role,
        content,
        sources,
        createdAt: now,
        updatedAt: now
    };
    messages.push(doc);
    return doc;
};

messageModel.find = (filter) => {
    const matched = messages.filter((m) => {
        if (filter.chat && String(m.chat) !== String(filter.chat)) {
            return false;
        }
        if (filter._id?.$gt && String(m._id) <= String(filter._id.$gt)) {
            return false;
        }
        if (
            filter.createdAt?.$lt &&
            m.createdAt.getTime() >= filter.createdAt.$lt.getTime()
        ) {
            return false;
        }
        return true;
    });
    return makeSortableQuery(matched);
};

messageModel.findOne = ({ _id, chat }) => ({
    select: async () =>
        messages.find(
            (m) =>
                String(m._id) === String(_id) &&
                String(m.chat) === String(chat)
        ) || null
});

messageModel.countDocuments = async (filter) => {
    return messages.filter((m) => {
        if (filter.chat && String(m.chat) !== String(filter.chat)) {
            return false;
        }
        if (filter._id?.$gt && String(m._id) <= String(filter._id.$gt)) {
            return false;
        }
        return true;
    }).length;
};

messageModel.deleteMany = async ({ chat }) => {
    for (let i = messages.length - 1; i >= 0; i--) {
        if (String(messages[i].chat) === String(chat)) {
            messages.splice(i, 1);
        }
    }
    return { acknowledged: true };
};

usageModel.create = async (doc) => ({
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date(),
    ...doc
});

// Track calls to Pinecone and Groq
let pineconeQueries = [];
let pineconeMatchesByWorkspace = new Map();
let groqCalls = [];
let groqBehavior = { failMode: null, customResponder: null };

knowledgeIndex.query = async (params) => {
    pineconeQueries.push(params);
    const wsId = params?.filter?.workspaceId?.$eq;
    const allMatches = pineconeMatchesByWorkspace.get(String(wsId)) || [];
    return {
        matches: allMatches.slice(0, params.topK || 4)
    };
};

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
    const urlStr = String(url);

    // Mock Gemini embedding endpoint
    if (urlStr.includes("generativelanguage.googleapis.com")) {
        return new Response(
            JSON.stringify({
                embeddings: [{ values: [0.1, 0.2, 0.3] }]
            }),
            {
                status: 200,
                headers: { "Content-Type": "application/json" }
            }
        );
    }

    // Mock Groq chat completions endpoint
    if (urlStr.includes("api.groq.com")) {
        const body = JSON.parse(init?.body || "{}");
        groqCalls.push(body);

        if (groqBehavior.failMode === "error") {
            return new Response(
                JSON.stringify({ error: { message: "Groq upstream error" } }),
                {
                    status: 500,
                    headers: { "Content-Type": "application/json" }
                }
            );
        }

        if (groqBehavior.failMode === "empty") {
            return new Response(
                JSON.stringify({
                    choices: [{ message: { role: "assistant", content: "" } }]
                }),
                {
                    status: 200,
                    headers: { "Content-Type": "application/json" }
                }
            );
        }

        const content = groqBehavior.customResponder
            ? groqBehavior.customResponder(body)
            : "Mock Groq answer";

        return new Response(
            JSON.stringify({
                id: "chatcmpl-test",
                choices: [
                    {
                        index: 0,
                        message: { role: "assistant", content }
                    }
                ]
            }),
            {
                status: 200,
                headers: { "Content-Type": "application/json" }
            }
        );
    }

    return originalFetch(url, init);
};

// Override authUser Redis dependency safely by mocking redisClient.get/set when needed
// Wait: authUser checks redisClient.get; when redisClient.isReady is false, redisClient.get isn't even called unless we make it ready.
Object.defineProperty(redisClient, "isReady", {
    get: () => true,
    configurable: true
});
redisClient.get = async (k) => (redisKv.has(k) ? redisKv.get(k) : null);
redisClient.set = async (k, v, opts = {}) => {
    if (opts?.NX && redisKv.has(k)) {
        return null;
    }
    redisKv.set(k, String(v));
    return "OK";
};
redisClient.del = async (k) => {
    redisKv.delete(k);
    return 1;
};

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/ai", aiRouter);

const server = app.listen(0);
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

const signCookieForUser = (user) => {
    const token = jwt.sign(
        {
            userId: user._id,
            email: user.email,
            jti: `jti-${String(user._id)}`,
            tokenVersion: user.tokenVersion ?? 0
        },
        process.env.JWT_TOKEN,
        { expiresIn: "1d" }
    );
    return `token=${token}`;
};

let userA;
let userB;
let wsA1;
let wsA2;
let wsB1;
let docA1;
let docA2;

beforeEach(() => {
    redisKv.clear();
    users.length = 0;
    workspaces.length = 0;
    documents.length = 0;
    chats.length = 0;
    messages.length = 0;
    pineconeQueries = [];
    pineconeMatchesByWorkspace.clear();
    groqCalls = [];
    groqBehavior = { failMode: null, customResponder: null };

    userA = {
        _id: new mongoose.Types.ObjectId(),
        username: "alice",
        email: "alice@example.com",
        tokenVersion: 0
    };
    userB = {
        _id: new mongoose.Types.ObjectId(),
        username: "bob",
        email: "bob@example.com",
        tokenVersion: 0
    };
    users.push(userA, userB);

    wsA1 = {
        _id: new mongoose.Types.ObjectId(),
        owner: userA._id,
        name: "Frontend Docs"
    };
    wsA2 = {
        _id: new mongoose.Types.ObjectId(),
        owner: userA._id,
        name: "Auth Docs"
    };
    wsB1 = {
        _id: new mongoose.Types.ObjectId(),
        owner: userB._id,
        name: "Bob Private"
    };
    workspaces.push(wsA1, wsA2, wsB1);

    docA1 = {
        _id: new mongoose.Types.ObjectId(),
        workspace: wsA1._id,
        name: "react-guide.pdf"
    };
    docA2 = {
        _id: new mongoose.Types.ObjectId(),
        workspace: wsA2._id,
        name: "jwt-guide.pdf"
    };
    documents.push(docA1, docA2);

    pineconeMatchesByWorkspace.set(String(wsA1._id), [
        {
            score: 0.92,
            metadata: {
                documentId: String(docA1._id),
                workspaceId: String(wsA1._id),
                chunkIndex: 0,
                text: "React is a JavaScript library for building user interfaces. Main features: 1. Component-based architecture. 2. Virtual DOM for fast updates."
            }
        }
    ]);

    pineconeMatchesByWorkspace.set(String(wsA2._id), [
        {
            score: 0.95,
            metadata: {
                documentId: String(docA2._id),
                workspaceId: String(wsA2._id),
                chunkIndex: 0,
                text: "JWT (JSON Web Token) is a compact signed token used for stateless authentication. Advantages include stateless verification and interoperability."
            }
        }
    ]);
});

after(() => {
    globalThis.fetch = originalFetch;
    server.close();
});

describe("Token Budget Utilities", () => {
    it("estimates tokens, truncates oversized text, and bounds recent history & chunks", () => {
        assert.equal(estimateTokens(""), 0);
        assert.ok(estimateTokens("hello world") >= 3);

        const truncated = truncateToTokenBudget("word ".repeat(300), 30);
        assert.ok(truncated.endsWith("...[truncated]"));
        assert.ok(estimateTokens(truncated) <= 45);

        const longHistory = Array.from({ length: 12 }, (_, idx) => ({
            role: idx % 2 === 0 ? "user" : "assistant",
            content: `Turn ${idx + 1}: ` + "detail ".repeat(40)
        }));
        const fitted = fitMessagesToBudget(longHistory, 350, 8);
        assert.ok(fitted.length > 0 && fitted.length < 12);
        assert.equal(
            fitted[fitted.length - 1].content.startsWith("Turn 12:"),
            true
        );

        const fittedChunks = fitDocumentChunksToBudget(
            [
                { sourceNumber: 1, text: "alpha ".repeat(150) },
                { sourceNumber: 2, text: "beta ".repeat(150) }
            ],
            300
        );
        assert.equal(fittedChunks.length, 1);
    });
});

describe("Contextual RAG Chat Scenarios (Tests A-I)", () => {
    it("Test A & B: Normal and multi-turn follow-ups preserve conversation context without extra title calls", async () => {
        const cookieA = signCookieForUser(userA);

        groqBehavior.customResponder = (body) => {
            const lastMsg = body.messages[body.messages.length - 1].content;
            if (lastMsg.includes("What is React?")) {
                return "TITLE: Understanding React\n\nReact is a JavaScript library used to build user interfaces.";
            }
            if (lastMsg.includes("What are its main features?")) {
                const hasPriorTurn = body.messages.some(
                    (m) =>
                        m.role === "user" &&
                        m.content === "What is React?"
                );
                assert.equal(hasPriorTurn, true);
                return "React's main features are: 1. Component-based UI, 2. Virtual DOM.";
            }
            const hasSecondTurn = body.messages.some(
                (m) =>
                    m.role === "assistant" &&
                    m.content.includes("Virtual DOM")
            );
            assert.equal(hasSecondTurn, true);
            return "The second feature is the Virtual DOM, which updates the UI efficiently.";
        };

        // Turn 1
        const r1 = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "What is React?",
                workspaceId: wsA1._id
            })
        });
        assert.equal(r1.status, 200);
        const j1 = await r1.json();
        assert.equal(j1.chatTitle, "Understanding React");
        assert.equal(j1.sources.length, 1);

        // Turn 2
        const r2 = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "What are its main features?",
                workspaceId: wsA1._id,
                chatId: j1.chatId
            })
        });
        assert.equal(r2.status, 200);
        const j2 = await r2.json();
        assert.match(j2.answer, /Virtual DOM/);
        // System prompt on follow-up must NOT ask for TITLE:
        assert.equal(
            groqCalls[1].messages[0].content.includes("TITLE:"),
            false
        );

        // Turn 3
        const r3 = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "Explain the second feature.",
                workspaceId: wsA1._id,
                chatId: j1.chatId
            })
        });
        assert.equal(r3.status, 200);
        const j3 = await r3.json();
        assert.match(j3.answer, /second feature is the Virtual DOM/i);
        assert.equal(j3.chatTitle, "Understanding React");
    });

    it("Test C: Long conversation uses rolling summary + bounded recent messages without duplication", async () => {
        const cookieA = signCookieForUser(userA);
        const chat = await chatModel.create({
            user: userA._id,
            workspace: wsA1._id,
            title: "React Deep Dive"
        });

        // Create 14 messages (exceeds default summaryTriggerUnsummarizedCount of 12)
        for (let i = 1; i <= 14; i++) {
            await messageModel.create({
                chat: chat._id,
                role: i % 2 === 1 ? "user" : "assistant",
                content: `Historical message ${i}`
            });
        }

        groqBehavior.customResponder = (body) => {
            if (
                body.messages[0].content.includes(
                    "concise rolling summary"
                )
            ) {
                return "Summary covering Historical messages 1 through 8 about React setup.";
            }
            return "Contextual answer using summary and recent window.";
        };

        const sumResult = await processChatSummaryJob(chat._id);
        assert.equal(sumResult.skipped, false);
        assert.equal(
            sumResult.summarizedCount,
            14 - ragContextConfig.recentWindowKeep
        );
        assert.equal(sumResult.summaryVersion, 1);
        assert.match(chat.summary, /Historical messages 1 through 8/);
        assert.ok(chat.summaryLastMessageId);
        assert.ok(chat.summaryUpdatedAt);

        // Running summarization again immediately should be a no-op
        const secondSum = await processChatSummaryJob(chat._id);
        assert.equal(secondSum.skipped, true);

        // Next askAI call should receive summary + ONLY unsummarized recent messages
        groqCalls = [];
        const res = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "Continue from our previous discussion",
                workspaceId: wsA1._id,
                chatId: chat._id
            })
        });
        assert.equal(res.status, 200);
        const sentMessages = groqCalls[0].messages;

        const summarySysMsg = sentMessages.find(
            (m) =>
                m.role === "system" &&
                m.content.includes("Historical messages 1 through 8")
        );
        assert.ok(summarySysMsg, "Groq should receive the rolling summary");

        const sentHistoryContents = sentMessages
            .filter((m) => m.role === "user" || m.role === "assistant")
            .slice(0, -1)
            .map((m) => m.content);

        // None of messages 1..8 should be duplicated as raw messages
        assert.equal(
            sentHistoryContents.some((c) => c === "Historical message 1"),
            false
        );
        assert.equal(
            sentHistoryContents.some((c) => c === "Historical message 8"),
            false
        );
        // Recent messages 9..14 should be present
        assert.equal(sentHistoryContents.includes("Historical message 9"), true);
        assert.equal(
            sentHistoryContents.includes("Historical message 14"),
            true
        );
    });

    it("Test D & E: Strict chat isolation and workspace isolation", async () => {
        const cookieA = signCookieForUser(userA);
        const cookieB = signCookieForUser(userB);

        const chat1 = await chatModel.create({
            user: userA._id,
            workspace: wsA1._id,
            title: "Chat 1"
        });
        chat1.summary = "SECRET_CHAT_1_SUMMARY";
        await messageModel.create({
            chat: chat1._id,
            role: "user",
            content: "SECRET_CHAT_1_MSG"
        });

        const chat2 = await chatModel.create({
            user: userA._id,
            workspace: wsA1._id,
            title: "Chat 2"
        });

        groqBehavior.customResponder = () => "Answer for chat 2";

        const rChat2 = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "Tell me about React",
                workspaceId: wsA1._id,
                chatId: chat2._id
            })
        });
        assert.equal(rChat2.status, 200);
        const serializedPayload = JSON.stringify(groqCalls[0].messages);
        assert.equal(serializedPayload.includes("SECRET_CHAT_1_SUMMARY"), false);
        assert.equal(serializedPayload.includes("SECRET_CHAT_1_MSG"), false);

        // Cross-workspace chatId rejected
        const rCrossWs = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "Hello",
                workspaceId: wsA2._id,
                chatId: chat1._id
            })
        });
        assert.equal(rCrossWs.status, 404);

        // Cross-user workspace access rejected
        const rCrossUser = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieB },
            body: JSON.stringify({
                question: "Steal docs",
                workspaceId: wsA1._id
            })
        });
        assert.equal(rCrossUser.status, 404);

        // Verify Pinecone query filter strictly used wsA1._id
        assert.equal(
            pineconeQueries[0].filter.workspaceId.$eq,
            String(wsA1._id)
        );
    });

    it("Test F: Empty Pinecone retrieval handles no-history vs conversational follow-up cleanly", async () => {
        const cookieA = signCookieForUser(userA);
        pineconeMatchesByWorkspace.set(String(wsA1._id), []);

        // New chat with 0 chunks -> does not call Groq
        const rNoHistory = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "What is in my empty workspace?",
                workspaceId: wsA1._id
            })
        });
        assert.equal(rNoHistory.status, 200);
        const jNoHistory = await rNoHistory.json();
        assert.match(jNoHistory.answer, /couldn't find relevant information/i);
        assert.equal(jNoHistory.sources.length, 0);
        assert.equal(groqCalls.length, 0);

        // Follow-up in existing chat with 0 chunks -> calls Groq with conversation history
        groqBehavior.customResponder = () =>
            "Based on our earlier discussion, you asked about your workspace.";
        const rFollowUp = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "Summarize what I just asked",
                workspaceId: wsA1._id,
                chatId: jNoHistory.chatId
            })
        });
        assert.equal(rFollowUp.status, 200);
        const jFollowUp = await rFollowUp.json();
        assert.equal(groqCalls.length, 1);
        assert.equal(jFollowUp.sources.length, 0);
        assert.match(
            groqCalls[0].messages[groqCalls[0].messages.length - 1].content,
            /No relevant document chunks were retrieved/
        );
    });

    it("Test G: Summarization failure preserves existing summary/messages and allows retry", async () => {
        const chat = await chatModel.create({
            user: userA._id,
            workspace: wsA1._id,
            title: "Resilient Summary Chat"
        });
        chat.summary = "Existing valid summary.";
        chat.summaryVersion = 2;

        for (let i = 1; i <= 12; i++) {
            await messageModel.create({
                chat: chat._id,
                role: i % 2 === 1 ? "user" : "assistant",
                content: `Turn ${i}`
            });
        }

        groqBehavior.failMode = "error";
        await assert.rejects(() => processChatSummaryJob(chat._id));

        // Existing summary & version untouched, messages preserved
        assert.equal(chat.summary, "Existing valid summary.");
        assert.equal(chat.summaryVersion, 2);
        assert.equal(
            messages.filter((m) => String(m.chat) === String(chat._id)).length,
            12
        );

        // Recover Groq and retry
        groqBehavior.failMode = null;
        groqBehavior.customResponder = () => "Updated summary after retry.";
        const retryResult = await processChatSummaryJob(chat._id);
        assert.equal(retryResult.skipped, false);
        assert.equal(chat.summary, "Updated summary after retry.");
        assert.equal(chat.summaryVersion, 3);
    });

    it("Test H: Groq failure does not create orphan chats, partial messages, or leak secrets", async () => {
        const cookieA = signCookieForUser(userA);
        groqBehavior.failMode = "error";

        const rNewFail = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "Will this fail cleanly?",
                workspaceId: wsA1._id
            })
        });
        assert.equal(rNewFail.status, 500);
        const bodyFail = await rNewFail.json();
        assert.equal(
            JSON.stringify(bodyFail).includes("test-groq-secret-key"),
            false
        );
        assert.equal(chats.length, 0);
        assert.equal(messages.length, 0);
    });

    it("Test I: Regression for auto-title, rename protection, pagination, switch, and delete", async () => {
        const cookieA = signCookieForUser(userA);
        groqBehavior.customResponder = (body) => {
            const lastMsg = body.messages[body.messages.length - 1].content;
            if (lastMsg.includes("Explain JWT authentication")) {
                return "TITLE: JWT Authentication\n\nJWT signs claims into a token.";
            }
            return "JWT is stateless and compact.";
        };

        const rCreate = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "Explain JWT authentication",
                workspaceId: wsA2._id
            })
        });
        assert.equal(rCreate.status, 200);
        const jCreate = await rCreate.json();
        assert.equal(jCreate.chatTitle, "JWT Authentication");

        // Manual rename
        const rRename = await fetch(
            `${baseUrl}/api/ai/chats/${jCreate.chatId}`,
            {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Cookie: cookieA
                },
                body: JSON.stringify({ title: "My Custom JWT Notes" })
            }
        );
        assert.equal(rRename.status, 200);

        // Follow-up must NOT overwrite manual title
        const rFollow = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "What are its benefits?",
                workspaceId: wsA2._id,
                chatId: jCreate.chatId
            })
        });
        assert.equal(rFollow.status, 200);
        const jFollow = await rFollow.json();
        assert.equal(jFollow.chatTitle, "My Custom JWT Notes");

        // Pagination check (4 messages total, limit=2)
        const rPage1 = await fetch(
            `${baseUrl}/api/ai/chats/${jCreate.chatId}/messages?limit=2`,
            { headers: { Cookie: cookieA } }
        );
        assert.equal(rPage1.status, 200);
        const jPage1 = await rPage1.json();
        assert.equal(jPage1.messages.length, 2);
        assert.equal(jPage1.hasMore, true);
        assert.ok(jPage1.nextCursor);

        const rPage2 = await fetch(
            `${baseUrl}/api/ai/chats/${jCreate.chatId}/messages?limit=2&before=${jPage1.nextCursor}`,
            { headers: { Cookie: cookieA } }
        );
        assert.equal(rPage2.status, 200);
        const jPage2 = await rPage2.json();
        assert.equal(jPage2.messages.length, 2);
        assert.equal(jPage2.hasMore, false);

        // Delete chat
        const rDelete = await fetch(
            `${baseUrl}/api/ai/chats/${jCreate.chatId}`,
            { method: "DELETE", headers: { Cookie: cookieA } }
        );
        assert.equal(rDelete.status, 200);
        assert.equal(chats.length, 0);
        assert.equal(messages.length, 0);
    });

    it("Concurrency lock rejects simultaneous requests to the same chat with 409", async () => {
        const cookieA = signCookieForUser(userA);
        const chat = await chatModel.create({
            user: userA._id,
            workspace: wsA1._id,
            title: "Locked Chat"
        });

        // Simulate active in-flight lock held in Redis
        redisKv.set(`lock:chat:${chat._id}`, "other-request-token");

        const rLocked = await fetch(`${baseUrl}/api/ai/ask`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "Concurrent question",
                workspaceId: wsA1._id,
                chatId: chat._id
            })
        });

        assert.equal(rLocked.status, 409);
        assert.equal(groqCalls.length, 0);
        // Lock owned by other request must remain intact
        assert.equal(
            redisKv.get(`lock:chat:${chat._id}`),
            "other-request-token"
        );
    });
});
