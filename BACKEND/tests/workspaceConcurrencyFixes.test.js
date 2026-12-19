import { beforeEach, describe, it } from "node:test";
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

const { default: mongoose } = await importBackend(
    "node_modules/mongoose/index.js"
);
const { default: redisClient } = await importBackend("src/config/redis.js");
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
const { default: PendingVectorCleanup } = await importBackend(
    "src/models/pendingVectorCleanup.model.js"
);
const { default: PendingTurnRollback } = await importBackend(
    "src/models/pendingTurnRollback.model.js"
);
const {
    acquireWorkspaceIndexingToken,
    acquireWorkspaceStreamToken,
    hasActiveWorkspaceIndexing,
    hasActiveWorkspaceStreams
} = await importBackend("src/services/redisLock.service.js");
const { deleteWorkspaceCascade } = await importBackend(
    "src/services/workspaceCleanup.service.js"
);
const { processDocumentIndexingJob } = await importBackend(
    "src/services/documentIndexingJob.service.js"
);
const {
    askAI,
    persistCompletedTurn,
    prepareAskRequestContext,
    streamAskAI
} = await importBackend("src/controllers/ai.controller.js");
const { uploadDocumentsBulk } = await importBackend(
    "src/controllers/document.controller.js"
);

// In-memory Redis mock supporting STRING, HASH, EXPIRE, and Lua scripts
let redisReadyState = true;
let evalHook = null;
const redisKv = new Map();
const redisHashes = new Map();
const redisTtls = new Map();

Object.defineProperty(redisClient, "isReady", {
    get: () => redisReadyState,
    configurable: true
});
redisClient.get = async (k) => (redisKv.has(k) ? redisKv.get(k) : null);
redisClient.set = async (k, v, opts = {}) => {
    if (opts?.NX && redisKv.has(k)) return null;
    redisKv.set(k, String(v));
    if (opts?.EX) redisTtls.set(k, Number(opts.EX));
    return "OK";
};
redisClient.del = async (k) => {
    redisKv.delete(k);
    redisHashes.delete(k);
    redisTtls.delete(k);
    return 1;
};
redisClient.expire = async (k, sec) => {
    redisTtls.set(k, Number(sec));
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
    if (typeof evalHook === "function") {
        await evalHook(script, keys, args);
    }
    const key = keys[0];
    if (script.includes('redis.call("hset"')) {
        if (!redisHashes.has(key)) redisHashes.set(key, new Map());
        redisHashes.get(key).set(String(args[0]), String(args[1]));
        redisTtls.set(key, Number(args[2]));
        return 1;
    }
    if (script.includes('redis.call("del"')) {
        if (redisKv.get(key) === args[0]) {
            redisKv.delete(key);
            redisTtls.delete(key);
            return 1;
        }
        return 0;
    }
    if (script.includes('redis.call("expire"')) {
        if (redisKv.get(key) === args[0]) {
            redisTtls.set(key, Number(args[1]));
            return 1;
        }
        return 0;
    }
    throw new Error(`Unsupported Lua script in mock: ${script}`);
};

let workspaces = [];
let documents = [];
let chats = [];
let messages = [];
let usages = [];

const oid = () => new mongoose.Types.ObjectId();

const matches = (doc, query = {}) =>
    Object.entries(query).every(([k, cond]) => {
        const val = doc[k];
        if (
            cond &&
            typeof cond === "object" &&
            !mongoose.isValidObjectId(cond) &&
            !(cond instanceof Date)
        ) {
            if ("$ne" in cond) return String(val) !== String(cond.$ne);
            if ("$in" in cond)
                return cond.$in.some((item) => String(item) === String(val));
        }
        return String(val) === String(cond);
    });

const wrapQuery = (getValue) => {
    const q = {
        select() {
            return q;
        },
        sort() {
            return q;
        },
        lean() {
            return Promise.resolve(getValue());
        },
        then(onFulfilled, onRejected) {
            return Promise.resolve(getValue()).then(onFulfilled, onRejected);
        }
    };
    return q;
};

workspaceModel.findOne = (q) =>
    wrapQuery(() => workspaces.find((w) => matches(w, q)) || null);
workspaceModel.findById = (id) =>
    wrapQuery(() => workspaces.find((w) => String(w._id) === String(id)) || null);
workspaceModel.find = (q) =>
    wrapQuery(() => workspaces.filter((w) => matches(w, q)));
workspaceModel.findOneAndUpdate = (q, update) =>
    wrapQuery(() => {
        const item = workspaces.find((w) => matches(w, q));
        if (!item) return null;
        if (update?.$set) Object.assign(item, update.$set);
        return { ...item };
    });
workspaceModel.deleteOne = async (q) => {
    const idx = workspaces.findIndex((w) => matches(w, q));
    if (idx >= 0) {
        workspaces.splice(idx, 1);
        return { deletedCount: 1 };
    }
    return { deletedCount: 0 };
};

documentModel.find = (q) =>
    wrapQuery(() => documents.filter((d) => matches(d, q)));
documentModel.findById = (id) =>
    wrapQuery(() => documents.find((d) => String(d._id) === String(id)) || null);
documentModel.create = async (data) => {
    const doc = { _id: oid(), ...data };
    documents.push(doc);
    return doc;
};
documentModel.findOneAndUpdate = (q, update) =>
    wrapQuery(() => {
        const item = documents.find((d) => matches(d, q));
        if (!item) return null;
        if (update?.$set) Object.assign(item, update.$set);
        return { ...item };
    });
documentModel.deleteOne = async (q) => {
    const idx = documents.findIndex((d) => matches(d, q));
    if (idx >= 0) {
        documents.splice(idx, 1);
        return { deletedCount: 1 };
    }
    return { deletedCount: 0 };
};
documentModel.deleteMany = async (q) => {
    const before = documents.length;
    documents = documents.filter((d) => !matches(d, q));
    return { deletedCount: before - documents.length };
};

let chatSaveHook = null;
let messageCreateHook = null;

chatModel.find = (q) => wrapQuery(() => chats.filter((c) => matches(c, q)));
chatModel.findOne = (q) =>
    wrapQuery(() => chats.find((c) => matches(c, q)) || null);
chatModel.create = async (data) => {
    const chat = {
        _id: oid(),
        ...data,
        lastMessageAt: new Date("2026-01-01T00:00:00Z"),
        async save() {
            if (chatSaveHook) await chatSaveHook(this);
            return this;
        }
    };
    chats.push(chat);
    return chat;
};
chatModel.deleteOne = async (q) => {
    const idx = chats.findIndex((c) => matches(c, q));
    if (idx >= 0) {
        chats.splice(idx, 1);
        return { deletedCount: 1 };
    }
    return { deletedCount: 0 };
};
chatModel.deleteMany = async (q) => {
    const before = chats.length;
    chats = chats.filter((c) => !matches(c, q));
    return { deletedCount: before - chats.length };
};

messageModel.create = async (data) => {
    if (messageCreateHook) await messageCreateHook(data);
    const msg = { _id: oid(), ...data };
    messages.push(msg);
    return msg;
};
messageModel.deleteMany = async (q) => {
    const before = messages.length;
    messages = messages.filter((m) => !matches(m, q));
    return { deletedCount: before - messages.length };
};
messageModel.countDocuments = async (q) =>
    messages.filter((m) => matches(m, q)).length;

let vectorCleanups = [];
let turnRollbacks = [];
for (const [Model, getList] of [
    [PendingVectorCleanup, () => vectorCleanups],
    [PendingTurnRollback, () => turnRollbacks]
]) {
    Model.findOneAndUpdate = (q, update, opts = {}) =>
        wrapQuery(() => {
            const list = getList();
            let item = list.find((r) => matches(r, q));
            if (!item && opts.upsert) {
                item = { _id: oid(), ...(update?.$setOnInsert || {}), ...(update?.$set || {}) };
                list.push(item);
                return { ...item };
            }
            if (!item) return null;
            if (update?.$set) Object.assign(item, update.$set);
            return { ...item };
        });
    Model.countDocuments = async (q) => getList().filter((r) => matches(r, q)).length;
}

usageModel.deleteOne = async (q) => {
    const idx = usages.findIndex((u) => matches(u, q));
    if (idx >= 0) {
        usages.splice(idx, 1);
        return { deletedCount: 1 };
    }
    return { deletedCount: 0 };
};

const makeMockRes = () => {
    const headers = {};
    const events = [];
    return {
        statusCode: 200,
        body: null,
        writableEnded: false,
        setHeader(k, v) {
            headers[k] = v;
        },
        flushHeaders() {},
        on() {},
        off() {},
        write(chunk) {
            events.push(chunk);
        },
        end() {
            this.writableEnded = true;
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
        events
    };
};

const userA = oid();
let wsA;
let docA;
let existingChat;

beforeEach(() => {
    redisReadyState = true;
    evalHook = null;
    chatSaveHook = null;
    messageCreateHook = null;
    redisKv.clear();
    redisHashes.clear();
    redisTtls.clear();

    wsA = oid();
    docA = oid();
    const existingChatId = oid();
    existingChat = {
        _id: existingChatId,
        workspace: wsA,
        user: userA,
        title: "Existing",
        lastMessageAt: new Date("2026-01-01T00:00:00Z"),
        async save() {
            if (chatSaveHook) await chatSaveHook(this);
            return this;
        }
    };

    workspaces = [
        { _id: wsA, name: "Alpha", owner: userA, isDeleting: false, deletionStartedAt: null }
    ];
    documents = [
        { _id: docA, workspace: wsA, owner: userA, name: "a.pdf", extractedText: "hello", embeddingStatus: "pending" }
    ];
    chats = [existingChat];
    messages = [
        { _id: oid(), chat: existingChatId, role: "user", content: "Old Q" },
        { _id: oid(), chat: existingChatId, role: "assistant", content: "Old A" }
    ];
    usages = [];
    vectorCleanups = [];
    turnRollbacks = [];
});

describe("Workspace deletion concurrency fixes (mocked services)", () => {
    it("1. heartbeat/release race: delayed in-flight heartbeat cannot resurrect a released stream token", async () => {
        const stream = await acquireWorkspaceStreamToken({
            workspaceId: wsA,
            heartbeatMs: 60_000
        });
        assert.equal(await hasActiveWorkspaceStreams({ workspaceId: wsA }), true);

        let resolveHeartbeatGate;
        let heartbeatStarted;
        const startedPromise = new Promise((r) => { heartbeatStarted = r; });

        // Delay the next atomic hash write (simulating slow Redis heartbeat)
        evalHook = async (script) => {
            if (script.includes('redis.call("hset"')) {
                heartbeatStarted();
                await new Promise((r) => { resolveHeartbeatGate = r; });
            }
        };

        const hbPromise = stream.triggerHeartbeat();
        await startedPromise;

        // Call release() WHILE the heartbeat write is still pending
        let released = false;
        const releasePromise = stream.release().then(() => { released = true; });

        await Promise.resolve();
        assert.equal(released, false, "release() must wait for in-flight heartbeat");

        // Let the delayed heartbeat write finish
        resolveHeartbeatGate();
        await Promise.all([hbPromise, releasePromise]);

        // Token must NOT have reappeared after release
        assert.equal(await hasActiveWorkspaceStreams({ workspaceId: wsA }), false);
        assert.equal(redisHashes.has(`active:workspace:streams:${wsA}`), false);
    });

    it("1b. multiple simultaneous streams remain isolated and expired tokens are pruned", async () => {
        const s1 = await acquireWorkspaceStreamToken({ workspaceId: wsA, ttlMs: 60_000 });
        const s2 = await acquireWorkspaceStreamToken({ workspaceId: wsA, ttlMs: 60_000 });
        // Seed a stale expired entry from a crashed process
        redisHashes.get(`active:workspace:streams:${wsA}`).set("crashed-token", String(Date.now() - 1000));

        await s1.release();
        assert.equal(await hasActiveWorkspaceStreams({ workspaceId: wsA }), true);
        assert.equal(
            redisHashes.get(`active:workspace:streams:${wsA}`).has("crashed-token"),
            false
        );

        await s2.release();
        assert.equal(await hasActiveWorkspaceStreams({ workspaceId: wsA }), false);
    });

    it("2a. worker cleans up partial multi-batch Pinecone writes if workspace is deleting on upsert error", async () => {
        const deletedVectorIds = [];
        const ws = workspaces[0];

        await assert.rejects(
            () =>
                processDocumentIndexingJob(
                    { documentId: docA },
                    {
                        documentModel,
                        workspaceModel,
                        generateDocumentEmbeddings: async () => [
                            { chunkIndex: 0, text: "b1", embedding: [0.1] },
                            { chunkIndex: 1, text: "b2", embedding: [0.2] }
                        ],
                        storeDocumentChunks: async () => {
                            // Batch 1 succeeded, deletion starts, batch 2 fails
                            ws.isDeleting = true;
                            throw new Error("Batch 2 Pinecone timeout");
                        },
                        deleteDocumentVectors: async (id) => {
                            deletedVectorIds.push(String(id));
                        }
                    }
                ),
            /Batch 2 Pinecone timeout/
        );

        assert.deepEqual(deletedVectorIds, [String(docA)]);
    });

    it("2b. worker propagates cleanup failure and retries cleanup even after Document record is deleted", async () => {
        const ws = workspaces[0];
        let cleanupCalls = 0;

        // First attempt: full upsert completes, workspace deleting, deleteDocumentVectors fails -> must THROW
        await assert.rejects(
            () =>
                processDocumentIndexingJob(
                    { documentId: docA },
                    {
                        documentModel,
                        workspaceModel,
                        generateDocumentEmbeddings: async () => [{ chunkIndex: 0, text: "x", embedding: [0.1] }],
                        storeDocumentChunks: async () => {
                            ws.isDeleting = true;
                            return { storedCount: 1 };
                        },
                        deleteDocumentVectors: async () => {
                            cleanupCalls += 1;
                            throw new Error("Pinecone delete 503");
                        }
                    }
                ),
            /Pinecone delete 503/
        );
        assert.equal(cleanupCalls, 1);

        // Simulate Document deleted from MongoDB before BullMQ retry runs
        documents = [];
        const retryResult = await processDocumentIndexingJob(
            { documentId: docA },
            {
                documentModel,
                workspaceModel,
                deleteDocumentVectors: async () => {
                    cleanupCalls += 1;
                }
            }
        );
        assert.equal(cleanupCalls, 2);
        assert.equal(retryResult.cleanedUp, true);
        assert.equal(retryResult.skipped, true);

        // Repeated cleanup attempt is completely idempotent
        const thirdResult = await processDocumentIndexingJob(
            { documentId: docA },
            {
                documentModel,
                workspaceModel,
                deleteDocumentVectors: async () => {
                    cleanupCalls += 1;
                }
            }
        );
        assert.equal(cleanupCalls, 3);
        assert.equal(thirdResult.cleanedUp, true);
    });

    it("3. delayed worker holding indexing lease blocks workspace deletion with 409, and retry cleans up vectors after Pinecone failure", async () => {
        const lease = await acquireWorkspaceIndexingToken({ workspaceId: wsA });
        assert.equal(await hasActiveWorkspaceIndexing({ workspaceId: wsA }), true);

        await assert.rejects(
            () =>
                deleteWorkspaceCascade({
                    workspaceId: wsA,
                    userId: userA,
                    deps: {
                        getDocJobState: async () => "not-found",
                        removeDocumentJob: async () => ({ removed: false, state: "not-found" }),
                        removeChatSummaryJob: async () => ({ removed: false, state: "not-found" }),
                        deleteDocumentVectors: async () => {
                            throw new Error("must not delete while worker lease is held");
                        }
                    }
                }),
            (err) => err.statusCode === 409
        );

        await lease.release();

        // Now simulate Pinecone failure on delete attempt 1 -> Document record MUST remain intact
        let vecCalls = 0;
        const deleteDeps = {
            getDocJobState: async () => "not-found",
            removeDocumentJob: async () => ({ removed: false, state: "not-found" }),
            removeChatSummaryJob: async () => ({ removed: false, state: "not-found" }),
            deleteDocumentVectors: async () => {
                vecCalls += 1;
                if (vecCalls === 1) throw new Error("Pinecone unavailable");
            }
        };

        await assert.rejects(
            () => deleteWorkspaceCascade({ workspaceId: wsA, userId: userA, deps: deleteDeps }),
            /Pinecone unavailable/
        );
        assert.equal(documents.length, 1, "Document record must not be deleted before vectors succeed");
        assert.equal(workspaces[0].isDeleting, true);

        // Retry completes cleanup
        const done = await deleteWorkspaceCascade({ workspaceId: wsA, userId: userA, deps: deleteDeps });
        assert.equal(done.deletedCounts.documents, 1);
        assert.equal(documents.length, 0);
        assert.equal(workspaces.length, 0);
    });

    it("4. stream registration fails closed with 503 when Redis is unavailable (askAI, streamAskAI, prepare)", async () => {
        redisReadyState = false;

        const prepared = await prepareAskRequestContext({
            body: { question: "hi", workspaceId: String(wsA) },
            user: { userId: String(userA) }
        });
        assert.equal(prepared.errorStatus, 503);

        const res1 = makeMockRes();
        await askAI(
            { body: { question: "hi", workspaceId: String(wsA) }, user: { userId: String(userA) } },
            res1
        );
        assert.equal(res1.statusCode, 503);

        const res2 = makeMockRes();
        await streamAskAI(
            { body: { question: "hi", workspaceId: String(wsA) }, user: { userId: String(userA) } },
            res2
        );
        assert.equal(res2.statusCode, 503);

        // Redis reconnects while a stream that DID register earlier is still running
        redisReadyState = true;
        const activeStream = await acquireWorkspaceStreamToken({ workspaceId: wsA });
        redisReadyState = false; // blip during stream
        await assert.rejects(
            () =>
                deleteWorkspaceCascade({
                    workspaceId: wsA,
                    userId: userA,
                    deps: { getDocJobState: async () => "not-found" }
                }),
            (err) => err.statusCode === 503
        );
        redisReadyState = true; // recovers while stream still active -> still blocks with 409!
        await assert.rejects(
            () =>
                deleteWorkspaceCascade({
                    workspaceId: wsA,
                    userId: userA,
                    deps: { getDocJobState: async () => "not-found" }
                }),
            (err) => err.statusCode === 409
        );
        await activeStream.release();
    });

    it("5a. persistCompletedTurn rolls back NEW chat, messages, and usage when failure happens at each step", async () => {
        // Failure on assistant Message.create -> removes user message & new chat
        let msgCalls = 0;
        messageCreateHook = async () => {
            msgCalls += 1;
            if (msgCalls === 2) throw new Error("Assistant msg write failed");
        };
        await assert.rejects(
            () =>
                persistCompletedTurn({
                    userId: userA,
                    workspaceId: wsA,
                    isNewChat: true,
                    existingChat: null,
                    trimmedQuestion: "Q",
                    generatedTitle: "New",
                    answer: "A",
                    sources: [],
                    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
                    requestType: "chat_stream",
                    durationMs: 10
                }),
            /Assistant msg write failed/
        );
        assert.equal(chats.length, 1); // only pre-existing chat
        assert.equal(messages.length, 2); // only pre-existing messages

        // Failure on chat.save() -> removes both new messages & new chat
        messageCreateHook = null;
        chatSaveHook = async () => {
            throw new Error("chat.save failed");
        };
        await assert.rejects(
            () =>
                persistCompletedTurn({
                    userId: userA,
                    workspaceId: wsA,
                    isNewChat: true,
                    existingChat: null,
                    trimmedQuestion: "Q2",
                    generatedTitle: "New2",
                    answer: "A2",
                    sources: [],
                    usage: null,
                    requestType: "chat",
                    durationMs: 10
                }),
            /chat\.save failed/
        );
        assert.equal(chats.length, 1);
        assert.equal(messages.length, 2);

        // Deletion starts after recordUsage -> deletes created Usage, messages & new chat
        chatSaveHook = null;
        await assert.rejects(
            () =>
                persistCompletedTurn({
                    userId: userA,
                    workspaceId: wsA,
                    isNewChat: true,
                    existingChat: null,
                    trimmedQuestion: "Q3",
                    generatedTitle: "New3",
                    answer: "A3",
                    sources: [],
                    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
                    requestType: "chat",
                    durationMs: 10,
                    deps: {
                        recordUsage: async (u) => {
                            const doc = { _id: oid(), ...u };
                            usages.push(doc);
                            workspaces[0].isDeleting = true;
                            return doc;
                        }
                    }
                }),
            (err) => err.statusCode === 409
        );
        assert.equal(usages.length, 0);
        assert.equal(chats.length, 1);
        assert.equal(messages.length, 2);
    });

    it("5b. persistCompletedTurn rollback on EXISTING chat removes ONLY the failed turn's messages", async () => {
        const originalMsgs = messages.map((m) => String(m._id));
        const originalTimestamp = existingChat.lastMessageAt.getTime();
        chatSaveHook = async () => {
            throw new Error("save failed on existing chat");
        };

        await assert.rejects(
            () =>
                persistCompletedTurn({
                    userId: userA,
                    workspaceId: wsA,
                    isNewChat: false,
                    existingChat,
                    trimmedQuestion: "New Q",
                    generatedTitle: null,
                    answer: "New A",
                    sources: [],
                    usage: null,
                    requestType: "chat_stream",
                    durationMs: 12
                }),
            /save failed on existing chat/
        );

        assert.equal(chats.length, 1);
        assert.deepEqual(
            messages.map((m) => String(m._id)),
            originalMsgs
        );
        assert.equal(existingChat.lastMessageAt.getTime(), originalTimestamp);
    });

    it("6. uploadDocumentsBulk stops immediately on 409 and skips remaining files", async () => {
        const res = makeMockRes();
        let findCalls = 0;
        const origFindOne = workspaceModel.findOne;

        // Flip isDeleting to true right after initial workspace check so file 1 gets 409
        workspaceModel.findOne = (q) =>
            wrapQuery(() => {
                findCalls += 1;
                const w = workspaces.find((item) => matches(item, q)) || null;
                if (findCalls >= 2 && w) w.isDeleting = true;
                return w;
            });

        try {
            await uploadDocumentsBulk(
                {
                    params: { workspaceId: String(wsA) },
                    user: { userId: String(userA) },
                    files: [
                        // Minimal invalid PDF bytes would fail with 400 before pre-create, so trigger isDeleting before loop
                        { originalname: "f1.pdf", buffer: Buffer.from("not-pdf"), size: 10 },
                        { originalname: "f2.pdf", buffer: Buffer.from("not-pdf"), size: 10 },
                        { originalname: "f3.pdf", buffer: Buffer.from("not-pdf"), size: 10 }
                    ]
                },
                res
            );
        } finally {
            workspaceModel.findOne = origFindOne;
        }

        assert.equal(res.statusCode, 409);
        assert.equal(res.body.uploaded.length, 0);
        assert.equal(res.body.failed.length, 3);
        assert.match(res.body.failed[1].message, /skipped/i);
        assert.match(res.body.failed[2].message, /skipped/i);
    });
});
