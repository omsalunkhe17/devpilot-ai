import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

process.env.JWT_TOKEN = "test-jwt-secret";
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.GROQ_API_KEY = "test-groq-secret-key";
process.env.PINECONE_API_KEY = "test-pinecone-key";
process.env.PINECONE_INDEX_HOST = "https://pinecone-test.invalid";
process.env.AI_INPUT_COST_PER_1M_TOKENS = "0.15";
process.env.AI_OUTPUT_COST_PER_1M_TOKENS = "0.60";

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
const { default: userModel } = await importBackend("src/models/user.model.js");
const { default: workspaceModel } = await importBackend(
    "src/models/workspace.model.js"
);
const { default: documentModel } = await importBackend(
    "src/models/document.model.js"
);
const { default: chatModel } = await importBackend("src/models/chat.model.js");
const { default: messageModel } = await importBackend(
    "node_modules/mongoose/index.js"
).then(() => importBackend("src/models/message.model.js"));
const { default: usageModel } = await importBackend("src/models/usage.model.js");
const { default: knowledgeIndex } = await importBackend(
    "src/services/pinecone.service.js"
);
const { classifyPdfError, sanitizeProcessingError } = await importBackend(
    "src/utils/pdfExtractor.js"
);
const {
    getInitialWorkspaceSuggestions,
    getContextualSuggestions
} = await importBackend("src/utils/suggestions.js");
const { normalizeUsageMetrics, recordUsage } = await importBackend(
    "src/services/usage.service.js"
);
const { default: aiRouter } = await importBackend("src/routes/ai.routes.js");
const { default: documentRouter } = await importBackend(
    "src/routes/document.routes.js"
);
const { default: usageRouter } = await importBackend(
    "src/routes/usage.routes.js"
);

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
const usages = [];

const makeQuery = (items) => {
    let result = [...items];
    const q = {
        sort(spec) {
            const entries = Object.entries(spec);
            result.sort((a, b) => {
                for (const [k, dir] of entries) {
                    const av =
                        k === "_id"
                            ? String(a._id)
                            : a[k] instanceof Date
                              ? a[k].getTime()
                              : a[k];
                    const bv =
                        k === "_id"
                            ? String(b._id)
                            : b[k] instanceof Date
                              ? b[k].getTime()
                              : b[k];
                    if (av < bv) return dir === -1 ? 1 : -1;
                    if (av > bv) return dir === -1 ? -1 : 1;
                }
                return 0;
            });
            return q;
        },
        limit(n) {
            result = result.slice(0, n);
            return q;
        },
        select() {
            return q;
        },
        lean: async () => result.map((item) => ({ ...item })),
        then: (resolve, reject) => Promise.resolve(result).then(resolve, reject)
    };
    return q;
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
        select: () => ({
            lean: async () => (match ? { ...match } : null),
            then: (resolve, reject) => Promise.resolve(match).then(resolve, reject)
        }),
        then: (resolve, reject) => Promise.resolve(match).then(resolve, reject)
    };
};

workspaceModel.find = ({ owner }) =>
    makeQuery(workspaces.filter((w) => String(w.owner) === String(owner)));

documentModel.findOne = async ({ _id, owner }) => {
    return (
        documents.find(
            (d) =>
                String(d._id) === String(_id) &&
                String(d.owner) === String(owner)
        ) || null
    );
};

documentModel.find = (filter) => {
    const matched = documents.filter((d) => {
        if (filter._id?.$in) {
            const ids = filter._id.$in.map(String);
            if (!ids.includes(String(d._id))) return false;
        }
        if (filter.workspace && String(d.workspace) !== String(filter.workspace)) {
            return false;
        }
        if (filter.owner && String(d.owner) !== String(filter.owner)) {
            return false;
        }
        if (
            filter.embeddingStatus &&
            d.embeddingStatus !== filter.embeddingStatus
        ) {
            return false;
        }
        return true;
    });
    return makeQuery(matched);
};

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

chatModel.findOne = (filter) => {
    const match =
        chats.find(
            (c) =>
                (!filter._id || String(c._id) === String(filter._id)) &&
                (!filter.user || String(c.user) === String(filter.user)) &&
                (!filter.workspace ||
                    String(c.workspace) === String(filter.workspace))
        ) || null;
    return {
        select: () => ({
            lean: async () => (match ? { ...match } : null),
            then: (resolve, reject) => Promise.resolve(match).then(resolve, reject)
        }),
        then: (resolve, reject) => Promise.resolve(match).then(resolve, reject)
    };
};

let msgCounter = 0;
messageModel.create = async ({ chat, role, content, sources = [] }) => {
    msgCounter += 1;
    const now = new Date(1700000000000 + msgCounter * 1000);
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
        if (filter.chat && String(m.chat) !== String(filter.chat)) return false;
        if (filter._id?.$gt && String(m._id) <= String(filter._id.$gt)) {
            return false;
        }
        return true;
    });
    return makeQuery(matched);
};

messageModel.countDocuments = async (filter) => {
    return messages.filter((m) => {
        if (filter.chat && String(m.chat) !== String(filter.chat)) return false;
        if (filter._id?.$gt && String(m._id) <= String(filter._id.$gt)) {
            return false;
        }
        return true;
    }).length;
};

usageModel.create = async (doc) => {
    const record = {
        _id: new mongoose.Types.ObjectId(),
        createdAt: new Date(),
        ...doc
    };
    usages.push(record);
    return record;
};

usageModel.aggregate = async (pipeline) => {
    const match = pipeline[0]?.$match || {};
    const group = pipeline[1]?.$group || {};
    const filtered = usages.filter((u) => {
        if (match.user && String(u.user) !== String(match.user)) return false;
        if (match.status && u.status !== match.status) return false;
        if (
            match.workspace &&
            String(u.workspace) !== String(match.workspace)
        ) {
            return false;
        }
        return true;
    });

    if (group._id === null) {
        if (!filtered.length) return [];
        return [
            {
                _id: null,
                totalRequests: filtered.length,
                totalPromptTokens: filtered.reduce(
                    (s, r) => s + r.promptTokens,
                    0
                ),
                totalCompletionTokens: filtered.reduce(
                    (s, r) => s + r.completionTokens,
                    0
                ),
                totalTokens: filtered.reduce((s, r) => s + r.totalTokens, 0),
                estimatedCostUsd: filtered.reduce(
                    (s, r) => s + r.estimatedCostUsd,
                    0
                ),
                estimatedRequestCount: filtered.filter((r) => r.isEstimated)
                    .length,
                avgDurationMs:
                    filtered.reduce((s, r) => s + r.durationMs, 0) /
                    filtered.length
            }
        ];
    }

    const buckets = new Map();
    for (const row of filtered) {
        let key;
        if (typeof group._id === "string" && group._id.startsWith("$")) {
            key = String(row[group._id.slice(1)]);
        } else {
            key = row.createdAt.toISOString().slice(0, 10);
        }
        const curr = buckets.get(key) || {
            _id: key,
            requests: 0,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            estimatedCostUsd: 0
        };
        curr.requests += 1;
        curr.promptTokens += row.promptTokens;
        curr.completionTokens += row.completionTokens;
        curr.totalTokens += row.totalTokens;
        curr.estimatedCostUsd += row.estimatedCostUsd;
        buckets.set(key, curr);
    }

    return [...buckets.values()];
};

let pineconeMatchesByWorkspace = new Map();
knowledgeIndex.query = async (params) => {
    const wsId = params?.filter?.workspaceId?.$eq;
    return {
        matches: (pineconeMatchesByWorkspace.get(String(wsId)) || []).slice(
            0,
            params.topK || 4
        )
    };
};

let streamChunks = [];
let streamDelayMs = 0;
const originalFetch = globalThis.fetch;

globalThis.fetch = async (url, init) => {
    const urlStr = String(url);

    if (urlStr.includes("generativelanguage.googleapis.com")) {
        return new Response(
            JSON.stringify({ embeddings: [{ values: [0.1, 0.2, 0.3] }] }),
            { status: 200, headers: { "Content-Type": "application/json" } }
        );
    }

    if (urlStr.includes("api.groq.com")) {
        const body = JSON.parse(init?.body || "{}");
        if (body.stream) {
            const encoder = new TextEncoder();
            const stream = new ReadableStream({
                async start(controller) {
                    for (const chunkObj of streamChunks) {
                        if (init?.signal?.aborted) {
                            controller.close();
                            return;
                        }
                        if (streamDelayMs > 0) {
                            await new Promise((r) =>
                                setTimeout(r, streamDelayMs)
                            );
                        }
                        controller.enqueue(
                            encoder.encode(
                                `data: ${JSON.stringify(chunkObj)}\n\n`
                            )
                        );
                    }
                    controller.enqueue(encoder.encode("data: [DONE]\n\n"));
                    controller.close();
                }
            });
            return new Response(stream, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" }
            });
        }
    }

    return originalFetch(url, init);
};

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/ai", aiRouter);
app.use("/api/documents", documentRouter);
app.use("/api/usage", usageRouter);

const server = app.listen(0);
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

const signCookieForUser = (user) => {
    const token = jwt.sign(
        {
            userId: user._id,
            email: user.email,
            jti: `jti-${String(user._id)}`,
            tokenVersion: 0
        },
        process.env.JWT_TOKEN,
        { expiresIn: "1d" }
    );
    return `token=${token}`;
};

const parseSseText = (text) => {
    return text
        .split(/\r?\n\r?\n/)
        .filter((f) => f.trim())
        .map((frame) => {
            const lines = frame.split(/\r?\n/);
            let event = "message";
            const dataLines = [];
            for (const line of lines) {
                if (line.startsWith("event:")) event = line.slice(6).trim();
                if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
            }
            return {
                event,
                data: JSON.parse(dataLines.join("\n"))
            };
        });
};

let userA;
let userB;
let wsA;
let docA;
let deletedDocId;

beforeEach(() => {
    redisKv.clear();
    users.length = 0;
    workspaces.length = 0;
    documents.length = 0;
    chats.length = 0;
    messages.length = 0;
    usages.length = 0;
    pineconeMatchesByWorkspace.clear();
    streamChunks = [];
    streamDelayMs = 0;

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

    wsA = {
        _id: new mongoose.Types.ObjectId(),
        owner: userA._id,
        name: "DevPilot Docs"
    };
    workspaces.push(wsA);

    docA = {
        _id: new mongoose.Types.ObjectId(),
        owner: userA._id,
        workspace: wsA._id,
        name: "architecture.pdf",
        fileSize: 4096,
        mimeType: "application/pdf",
        totalPages: 2,
        pages: [
            { pageNumber: 1, text: "DevPilot uses Redis for BullMQ and locks." },
            { pageNumber: 2, text: "Pinecone stores 768-dim document vectors." }
        ],
        extractedText:
            "DevPilot uses Redis for BullMQ and locks.\n\nPinecone stores 768-dim document vectors.",
        embeddingStatus: "completed",
        processingStage: "completed",
        processingError: "",
        createdAt: new Date()
    };
    deletedDocId = new mongoose.Types.ObjectId();
    documents.push(docA);

    pineconeMatchesByWorkspace.set(String(wsA._id), [
        {
            score: 0.91,
            metadata: {
                documentId: String(docA._id),
                documentName: docA.name,
                workspaceId: String(wsA._id),
                chunkIndex: 0,
                pageNumber: 2,
                text: "Pinecone stores 768-dim document vectors."
            }
        },
        {
            score: 0.85,
            metadata: {
                documentId: String(deletedDocId),
                documentName: "deleted-old.pdf",
                workspaceId: String(wsA._id),
                chunkIndex: 0,
                pageNumber: 1,
                text: "Stale vector from a deleted document."
            }
        }
    ]);
});

after(() => {
    globalThis.fetch = originalFetch;
    server.close();
});

describe("DevPilot AI Product Enhancements", () => {
    it("Feature 1 & 5: SSE streaming strips TITLE prefix, emits tokens/done, excludes deleted docs, and records exact usage", async () => {
        const cookieA = signCookieForUser(userA);
        streamChunks = [
            { choices: [{ delta: { content: "TITLE: Pinecone " } }] },
            { choices: [{ delta: { content: "Vector Storage\n\n" } }] },
            { choices: [{ delta: { content: "Pinecone stores " } }] },
            { choices: [{ delta: { content: "768-dim vectors." } }] },
            {
                choices: [{ delta: {} }],
                x_groq: {
                    usage: {
                        prompt_tokens: 120,
                        completion_tokens: 18,
                        total_tokens: 138
                    }
                }
            }
        ];

        const res = await fetch(`${baseUrl}/api/ai/ask/stream`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "How are vectors stored?",
                workspaceId: wsA._id
            })
        });

        assert.equal(res.status, 200);
        const sseText = await res.text();
        const events = parseSseText(sseText);

        const tokenText = events
            .filter((e) => e.event === "token")
            .map((e) => e.data.delta)
            .join("");
        assert.equal(tokenText.includes("TITLE:"), false);
        assert.equal(tokenText, "Pinecone stores 768-dim vectors.");

        const doneEvent = events.find((e) => e.event === "done");
        assert.ok(doneEvent);
        assert.equal(doneEvent.data.chatTitle, "Pinecone Vector Storage");
        assert.equal(doneEvent.data.sources.length, 1);
        assert.equal(doneEvent.data.sources[0].pageNumber, 2);
        assert.equal(
            doneEvent.data.sources[0].documentName,
            "architecture.pdf"
        );
        assert.ok(doneEvent.data.suggestions.length > 0);
        assert.equal(doneEvent.data.usage.isEstimated, false);
        assert.equal(doneEvent.data.usage.totalTokens, 138);

        // Saved once in MongoDB
        assert.equal(chats.length, 1);
        assert.equal(messages.length, 2);
        assert.equal(usages.length, 1);
        assert.equal(usages[0].requestType, "chat_stream");
    });

    it("Feature 1: Client disconnect aborts stream without persisting partial messages", async () => {
        const cookieA = signCookieForUser(userA);
        streamDelayMs = 60;
        streamChunks = [
            { choices: [{ delta: { content: "Part 1 " } }] },
            { choices: [{ delta: { content: "Part 2 " } }] },
            { choices: [{ delta: { content: "Part 3" } }] },
            { choices: [{ delta: { content: "Part 4" } }] }
        ];

        const abortController = new AbortController();
        const res = await fetch(`${baseUrl}/api/ai/ask/stream`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Cookie: cookieA },
            body: JSON.stringify({
                question: "Long answer please",
                workspaceId: wsA._id
            }),
            signal: abortController.signal
        });

        setTimeout(() => abortController.abort(), 45);
        await assert.rejects(() => res.text());

        await new Promise((r) => setTimeout(r, 100));
        assert.equal(chats.length, 0);
        assert.equal(messages.length, 0);
        assert.equal(usages.length, 0);
    });

    it("Feature 2: Secure document preview enforces ownership and returns pages without filesystem paths", async () => {
        const cookieA = signCookieForUser(userA);
        const cookieB = signCookieForUser(userB);

        const rOk = await fetch(
            `${baseUrl}/api/documents/${docA._id}/preview`,
            { headers: { Cookie: cookieA } }
        );
        assert.equal(rOk.status, 200);
        const jOk = await rOk.json();
        assert.equal(jOk.document.name, "architecture.pdf");
        assert.equal(jOk.document.pages.length, 2);
        assert.equal(jOk.document.hasPageNumbers, true);
        assert.equal("path" in jOk.document, false);

        const rForbidden = await fetch(
            `${baseUrl}/api/documents/${docA._id}/preview`,
            { headers: { Cookie: cookieB } }
        );
        assert.equal(rForbidden.status, 404);
    });

    it("Feature 3: Suggested questions work for indexed workspaces and contextual follow-ups", async () => {
        const cookieA = signCookieForUser(userA);

        const rInit = await fetch(
            `${baseUrl}/api/ai/workspaces/${wsA._id}/suggestions`,
            { headers: { Cookie: cookieA } }
        );
        assert.equal(rInit.status, 200);
        const jInit = await rInit.json();
        assert.ok(jInit.suggestions.length >= 4);

        assert.equal(getInitialWorkspaceSuggestions([]).length, 0);
        const followUps = getContextualSuggestions({
            question: "What is Pinecone?",
            answer: "Pinecone stores 768-dimensional vectors.",
            sources: [{ sourceNumber: 1 }]
        });
        assert.ok(followUps.length >= 2);
    });

    it("Feature 4: PDF and worker errors classify safely without exposing raw stacks", () => {
        assert.match(
            classifyPdfError(new Error("Need a password to open PDF")),
            /Password-protected/i
        );
        assert.match(
            classifyPdfError(new Error("Invalid PDF structure")),
            /Invalid or corrupted/i
        );
        const safe = sanitizeProcessingError(
            new Error("Pinecone 503 internal key=secret")
        );
        assert.equal(safe.includes("secret"), false);
        assert.match(safe, /Vector storage/i);
    });

    it("Feature 5: Usage dashboard summary aggregates exact & estimated tokens and excludes failed zero-token runs", async () => {
        const cookieA = signCookieForUser(userA);
        const cookieB = signCookieForUser(userB);

        const est = normalizeUsageMetrics({
            providerUsage: null,
            estimatedPromptTokens: 50,
            estimatedCompletionTokens: 25
        });
        assert.equal(est.isEstimated, true);
        assert.equal(est.totalTokens, 75);

        await recordUsage({
            userId: userA._id,
            workspaceId: wsA._id,
            promptTokens: 1000,
            completionTokens: 500,
            totalTokens: 1500,
            isEstimated: false,
            requestType: "chat_stream",
            durationMs: 250,
            status: "success"
        });
        // Failed with 0 tokens should not be recorded
        await recordUsage({
            userId: userA._id,
            workspaceId: wsA._id,
            promptTokens: 0,
            completionTokens: 0,
            requestType: "chat_stream",
            status: "failed"
        });

        const rSummary = await fetch(`${baseUrl}/api/usage/summary?range=30d`, {
            headers: { Cookie: cookieA }
        });
        assert.equal(rSummary.status, 200);
        const jSummary = await rSummary.json();
        assert.equal(jSummary.totals.totalRequests, 1);
        assert.equal(jSummary.totals.totalTokens, 1500);
        assert.equal(jSummary.pricingConfigured, true);

        // User B cannot filter by User A's workspace
        const rOtherWs = await fetch(
            `${baseUrl}/api/usage/summary?workspaceId=${wsA._id}`,
            { headers: { Cookie: cookieB } }
        );
        assert.equal(rOtherWs.status, 404);
    });

    it("Feature 6: Export supports Markdown, TXT, and PDF for full conversations with ownership checks", async () => {
        const cookieA = signCookieForUser(userA);
        const cookieB = signCookieForUser(userB);

        const chat = await chatModel.create({
            user: userA._id,
            workspace: wsA._id,
            title: "Architecture Export Test"
        });

        // Create >50 messages to verify multi-batch complete export
        for (let i = 1; i <= 55; i++) {
            await messageModel.create({
                chat: chat._id,
                role: i % 2 === 1 ? "user" : "assistant",
                content:
                    i === 2
                        ? "```js\nconsole.log('code block');\n```"
                        : `Export message ${i}`,
                sources:
                    i === 2
                        ? [
                              {
                                  sourceNumber: 1,
                                  documentId: docA._id,
                                  documentName: "architecture.pdf",
                                  pageNumber: 2
                              }
                          ]
                        : []
            });
        }

        // Markdown export
        const rMd = await fetch(
            `${baseUrl}/api/ai/chats/${chat._id}/export?format=md`,
            { headers: { Cookie: cookieA } }
        );
        assert.equal(rMd.status, 200);
        const mdBody = await rMd.text();
        assert.match(mdBody, /# Architecture Export Test/);
        assert.match(mdBody, /Export message 55/);
        assert.match(mdBody, /\[Source 1\] architecture\.pdf, Page 2/);
        assert.equal(mdBody.includes(String(chat._id)), false);

        // Text export
        const rTxt = await fetch(
            `${baseUrl}/api/ai/chats/${chat._id}/export?format=txt`,
            { headers: { Cookie: cookieA } }
        );
        assert.equal(rTxt.status, 200);
        const txtBody = await rTxt.text();
        assert.match(txtBody, /User \[/);
        assert.match(txtBody, /Assistant \[/);
        assert.match(txtBody, /Export message 55/);

        // PDF export
        const rPdf = await fetch(
            `${baseUrl}/api/ai/chats/${chat._id}/export?format=pdf`,
            { headers: { Cookie: cookieA } }
        );
        assert.equal(rPdf.status, 200);
        const pdfBytes = new Uint8Array(await rPdf.arrayBuffer());
        const pdfHeader = Buffer.from(pdfBytes.slice(0, 5)).toString("utf8");
        assert.equal(pdfHeader, "%PDF-");

        // Cross-user export blocked
        const rOther = await fetch(
            `${baseUrl}/api/ai/chats/${chat._id}/export?format=md`,
            { headers: { Cookie: cookieB } }
        );
        assert.equal(rOther.status, 404);
    });
});
