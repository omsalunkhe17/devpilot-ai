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
    acquireRenewableLock,
    acquireWorkspaceStreamToken,
    hasActiveWorkspaceStreams,
    releaseLockAtomic,
    renewLockAtomic
} = await importBackend("src/services/redisLock.service.js");
const { deleteWorkspaceCascade } = await importBackend(
    "src/services/workspaceCleanup.service.js"
);
const { processDocumentIndexingJob } = await importBackend(
    "src/services/documentIndexingJob.service.js"
);
const { persistCompletedTurn } = await importBackend(
    "src/controllers/ai.controller.js"
);
const { processSingleUploadedFile, uploadDocument } = await importBackend(
    "src/controllers/document.controller.js"
);
const { renameChat } = await importBackend("src/controllers/chat.controller.js");
const { getUsageSummary } = await importBackend(
    "src/controllers/usage.controller.js"
);
const { default: workspaceRouter } = await importBackend(
    "src/routes/workspace.routes.js"
);

// In-memory Redis mock supporting STRING, HASH, EXPIRE, and Lua compare-and-del/expire
let redisReadyState = true;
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
redisClient.hSet = async (k, field, value) => {
    if (!redisHashes.has(k)) redisHashes.set(k, new Map());
    redisHashes.get(k).set(String(field), String(value));
    return 1;
};
redisClient.hGetAll = async (k) => {
    const m = redisHashes.get(k);
    if (!m) return {};
    return Object.fromEntries(m.entries());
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
        redisTtls.set(key, Number(args[2]));
        return 1;
    }
    const expected = args[0];
    if (script.includes('redis.call("del"')) {
        if (redisKv.get(key) === expected) {
            redisKv.delete(key);
            redisTtls.delete(key);
            return 1;
        }
        return 0;
    }
    if (script.includes('redis.call("expire"')) {
        if (redisKv.get(key) === expected) {
            redisTtls.set(key, Number(args[1]));
            return 1;
        }
        return 0;
    }
    throw new Error(`Unsupported Lua script in mock: ${script}`);
};

// In-memory Mongo collection mocks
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
            if ("$gte" in cond)
                return new Date(val).getTime() >= new Date(cond.$gte).getTime();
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

chatModel.find = (q) => wrapQuery(() => chats.filter((c) => matches(c, q)));
chatModel.findOne = (q) =>
    wrapQuery(() => chats.find((c) => matches(c, q)) || null);
chatModel.create = async (data) => {
    const chat = { _id: oid(), ...data };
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
    const msg = { _id: oid(), ...data };
    messages.push(msg);
    return msg;
};
messageModel.deleteMany = async (q) => {
    const before = messages.length;
    messages = messages.filter((m) => !matches(m, q));
    return { deletedCount: before - messages.length };
};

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

usageModel.aggregate = async (pipeline) => {
    const match = pipeline[0]?.$match || {};
    const filtered = usages.filter((u) => {
        if (match.user && String(u.user) !== String(match.user)) return false;
        if (match.status && u.status !== match.status) return false;
        if (match.workspace && String(u.workspace) !== String(match.workspace))
            return false;
        return true;
    });
    const groupId = pipeline[1]?.$group?._id;
    if (groupId === "$workspace") {
        const map = new Map();
        for (const u of filtered) {
            const key = String(u.workspace);
            const cur = map.get(key) || {
                _id: u.workspace,
                requests: 0,
                promptTokens: 0,
                completionTokens: 0,
                totalTokens: 0,
                estimatedCostUsd: 0
            };
            cur.requests += 1;
            cur.promptTokens += u.promptTokens;
            cur.completionTokens += u.completionTokens;
            cur.totalTokens += u.totalTokens;
            map.set(key, cur);
        }
        return [...map.values()];
    }
    return [];
};

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/workspaces", workspaceRouter);
app.get(
    "/api/usage/summary",
    (req, res, next) => {
        req.user = { userId: req.headers["x-user-id"] };
        next();
    },
    getUsageSummary
);

const server = app.listen(0);
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const makeCookie = (userId) =>
    `token=${jwt.sign({ userId: String(userId), jti: `jti-${userId}` }, process.env.JWT_TOKEN)}`;
const makeMockRes = () => ({
    statusCode: 200,
    body: null,
    status(code) {
        this.statusCode = code;
        return this;
    },
    json(payload) {
        this.body = payload;
        return this;
    }
});

after(() => {
    server.close();
});

const userA = oid();
const userB = oid();
let wsA1;
let wsA2;
let wsB1;
let docA1;
let docA2;
let docB1;
let chatA1;
let chatA2;
let chatB1;

beforeEach(() => {
    redisReadyState = true;
    redisKv.clear();
    redisHashes.clear();
    redisTtls.clear();
    vectorCleanups = [];
    turnRollbacks = [];
    redisKv.set(`user_token_version:${userA}`, "0");
    redisKv.set(`user_token_version:${userB}`, "0");

    wsA1 = oid();
    wsA2 = oid();
    wsB1 = oid();
    docA1 = oid();
    docA2 = oid();
    docB1 = oid();
    chatA1 = oid();
    chatA2 = oid();
    chatB1 = oid();

    workspaces = [
        { _id: wsA1, name: "Alpha Docs", description: "Main", owner: userA, isDeleting: false, deletionStartedAt: null },
        { _id: wsA2, name: "Beta Docs", description: "Keep me", owner: userA, isDeleting: false, deletionStartedAt: null },
        { _id: wsB1, name: "Other User", description: "Secret", owner: userB, isDeleting: false, deletionStartedAt: null }
    ];
    documents = [
        { _id: docA1, workspace: wsA1, owner: userA, name: "a1.pdf", extractedText: "hello world", embeddingStatus: "failed" },
        { _id: docA2, workspace: wsA2, owner: userA, name: "a2.pdf", extractedText: "keep", embeddingStatus: "completed" },
        { _id: docB1, workspace: wsB1, owner: userB, name: "b1.pdf", extractedText: "secret", embeddingStatus: "completed" }
    ];
    chats = [
        { _id: chatA1, workspace: wsA1, user: userA, title: "Chat A1" },
        { _id: chatA2, workspace: wsA2, user: userA, title: "Chat A2" },
        { _id: chatB1, workspace: wsB1, user: userB, title: "Chat B1" }
    ];
    messages = [
        { _id: oid(), chat: chatA1, role: "user", content: "Hello" },
        { _id: oid(), chat: chatA1, role: "assistant", content: "Hi" },
        { _id: oid(), chat: chatA2, role: "user", content: "Keep" },
        { _id: oid(), chat: chatB1, role: "user", content: "Other" }
    ];
    usages = [
        { _id: oid(), user: userA, workspace: wsA1, status: "success", promptTokens: 100, completionTokens: 50, totalTokens: 150 },
        { _id: oid(), user: userA, workspace: wsA2, status: "success", promptTokens: 40, completionTokens: 20, totalTokens: 60 }
    ];
});

describe("Workspace rename & hardened cascading delete (mocked services)", () => {
    it("PATCH /workspaces/:workspaceId renames owned workspace and enforces ownership, validation, and isDeleting", async () => {
        const resOther = await fetch(`${baseUrl}/api/workspaces/${wsB1}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Cookie: makeCookie(userA) },
            body: JSON.stringify({ name: "Hijacked" })
        });
        assert.equal(resOther.status, 404);

        const resEmpty = await fetch(`${baseUrl}/api/workspaces/${wsA1}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Cookie: makeCookie(userA) },
            body: JSON.stringify({ name: "   " })
        });
        assert.equal(resEmpty.status, 400);

        const resOk = await fetch(`${baseUrl}/api/workspaces/${wsA1}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Cookie: makeCookie(userA) },
            body: JSON.stringify({ name: "  Alpha   Renamed  " })
        });
        assert.equal(resOk.status, 200);
        assert.equal((await resOk.json()).workspace.name, "Alpha Renamed");

        workspaces[0].isDeleting = true;
        const resDeleting = await fetch(`${baseUrl}/api/workspaces/${wsA1}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Cookie: makeCookie(userA) },
            body: JSON.stringify({ name: "Blocked" })
        });
        assert.equal(resDeleting.status, 409);
    });

    it("fails closed with 503 when Redis is unavailable", async () => {
        redisReadyState = false;

        await assert.rejects(
            () =>
                deleteWorkspaceCascade({
                    workspaceId: wsA1,
                    userId: userA,
                    deps: {
                        getDocJobState: async () => "not-found",
                        removeDocumentJob: async () => ({ removed: false, state: "not-found" }),
                        removeChatSummaryJob: async () => ({ removed: false, state: "not-found" }),
                        deleteDocumentVectors: async () => {}
                    }
                }),
            (err) => err.statusCode === 503
        );
        assert.equal(workspaces.length, 3);
        assert.equal(workspaces[0].isDeleting, false);
    });

    it("blocks deletion with 409 when a NEW-CHAT stream (no chatId) is active, and allows it after release", async () => {
        const stream = await acquireWorkspaceStreamToken({ workspaceId: wsA1 });
        assert.equal(await hasActiveWorkspaceStreams({ workspaceId: wsA1 }), true);

        await assert.rejects(
            () =>
                deleteWorkspaceCascade({
                    workspaceId: wsA1,
                    userId: userA,
                    deps: {
                        getDocJobState: async () => "not-found",
                        removeDocumentJob: async () => ({ removed: false, state: "not-found" }),
                        removeChatSummaryJob: async () => ({ removed: false, state: "not-found" }),
                        deleteDocumentVectors: async () => {
                            throw new Error("should not delete vectors during active stream");
                        }
                    }
                }),
            (err) => err.statusCode === 409
        );

        assert.equal(workspaces.find((w) => String(w._id) === String(wsA1)).isDeleting, false);

        // Simulate abort/error releasing token
        await stream.release();
        assert.equal(await hasActiveWorkspaceStreams({ workspaceId: wsA1 }), false);

        const deleted = await deleteWorkspaceCascade({
            workspaceId: wsA1,
            userId: userA,
            deps: {
                getDocJobState: async () => "not-found",
                removeDocumentJob: async () => ({ removed: false, state: "not-found" }),
                removeChatSummaryJob: async () => ({ removed: false, state: "not-found" }),
                deleteDocumentVectors: async () => {}
            }
        });
        assert.equal(deleted.workspaceId, String(wsA1));
    });

    it("blocks deletion with 409 when an existing-chat stream lock is active", async () => {
        redisKv.set(`lock:chat:${chatA1}`, "active-token");

        await assert.rejects(
            () =>
                deleteWorkspaceCascade({
                    workspaceId: wsA1,
                    userId: userA,
                    deps: {
                        getDocJobState: async () => "not-found",
                        removeDocumentJob: async () => ({ removed: false, state: "not-found" }),
                        removeChatSummaryJob: async () => ({ removed: false, state: "not-found" }),
                        deleteDocumentVectors: async () => {
                            throw new Error("should not delete vectors");
                        }
                    }
                }),
            (err) => err.statusCode === 409
        );

        assert.equal(workspaces.find((w) => String(w._id) === String(wsA1)).isDeleting, false);
    });

    it("atomic Lua release cannot delete another owner's lock and renew updates TTL only for owner", async () => {
        await redisClient.set("lock:test:1", "owner-A", { NX: true, EX: 10 });

        // Wrong owner cannot renew or release
        assert.equal(
            await renewLockAtomic({ lockKey: "lock:test:1", lockToken: "owner-B", ttlSeconds: 60 }),
            false
        );
        assert.equal(
            await releaseLockAtomic({ lockKey: "lock:test:1", lockToken: "owner-B" }),
            false
        );
        assert.equal(redisKv.get("lock:test:1"), "owner-A");
        assert.equal(redisTtls.get("lock:test:1"), 10);

        // True owner can renew and release
        assert.equal(
            await renewLockAtomic({ lockKey: "lock:test:1", lockToken: "owner-A", ttlSeconds: 60 }),
            true
        );
        assert.equal(redisTtls.get("lock:test:1"), 60);
        assert.equal(
            await releaseLockAtomic({ lockKey: "lock:test:1", lockToken: "owner-A" }),
            true
        );
        assert.equal(redisKv.get("lock:test:1"), undefined);
    });

    it("stops cleanup safely when deletion lock ownership is lost mid-run", async () => {
        let vectorsCalled = 0;

        await assert.rejects(
            () =>
                deleteWorkspaceCascade({
                    workspaceId: wsA1,
                    userId: userA,
                    deps: {
                        lockTtlSeconds: 5,
                        lockRenewIntervalMs: 15,
                        getDocJobState: async () => "waiting",
                        removeDocumentJob: async () => {
                            // Simulate lock stolen by another owner before heartbeat fires
                            redisKv.set(`lock:workspace:delete:${wsA1}`, "stolen-token");
                            await new Promise((r) => setTimeout(r, 40));
                            return { removed: true, state: "waiting" };
                        },
                        removeChatSummaryJob: async () => ({ removed: false, state: "not-found" }),
                        deleteDocumentVectors: async () => {
                            vectorsCalled += 1;
                        }
                    }
                }),
            (err) => err.statusCode === 409 && /lock was lost/i.test(err.message)
        );

        assert.equal(vectorsCalled, 0);
        // Stolen lock must NOT have been deleted by the original owner's finally block
        assert.equal(redisKv.get(`lock:workspace:delete:${wsA1}`), "stolen-token");
        // Workspace & MongoDB records remain intact for safe retry
        assert.ok(workspaces.some((w) => String(w._id) === String(wsA1)));
        assert.equal(documents.length, 3);
    });

    it("persistCompletedTurn rejects new-chat persistence if workspace deletion began", async () => {
        workspaces[0].isDeleting = true;
        const chatsBefore = chats.length;
        const msgsBefore = messages.length;

        await assert.rejects(
            () =>
                persistCompletedTurn({
                    userId: userA,
                    workspaceId: wsA1,
                    isNewChat: true,
                    existingChat: null,
                    trimmedQuestion: "Hello?",
                    generatedTitle: "Orphan Chat",
                    answer: "Should not persist",
                    sources: [],
                    usage: null,
                    requestType: "chat_stream",
                    durationMs: 25
                }),
            (err) => err.statusCode === 409
        );

        assert.equal(chats.length, chatsBefore);
        assert.equal(messages.length, msgsBefore);
    });

    it("upload TOCTOU race: cleans up if deletion begins during PDF parse or before/after enqueue", async () => {
        const ws = workspaces.find((w) => String(w._id) === String(wsA1));
        const removedJobs = [];

        // Case 1: deletion starts during PDF extraction -> no Document created
        const docsBefore = documents.length;
        const res1 = await processSingleUploadedFile({
            file: { originalname: "race1.pdf", buffer: Buffer.from("x"), size: 10 },
            workspace: ws,
            userId: userA,
            deps: {
                extractPdfContent: async () => {
                    ws.isDeleting = true;
                    return { extractedText: "Some text", totalPages: 1, pages: [] };
                },
                enqueueDocumentIndexing: async () => {
                    throw new Error("should not enqueue");
                },
                removeDocumentJob: async (id) => removedJobs.push(id)
            }
        });
        assert.equal(res1.ok, false);
        assert.equal(res1.statusCode, 409);
        assert.equal(documents.length, docsBefore);

        // Case 2: deletion starts during enqueue -> removes job AND deletes newly created doc
        ws.isDeleting = false;
        const res2 = await processSingleUploadedFile({
            file: { originalname: "race2.pdf", buffer: Buffer.from("x"), size: 10 },
            workspace: ws,
            userId: userA,
            deps: {
                extractPdfContent: async () => ({ extractedText: "Some text", totalPages: 1, pages: [] }),
                enqueueDocumentIndexing: async () => {
                    ws.isDeleting = true;
                },
                removeDocumentJob: async (id) => {
                    removedJobs.push(String(id));
                    return { removed: true, state: "waiting" };
                }
            }
        });
        assert.equal(res2.ok, false);
        assert.equal(res2.statusCode, 409);
        assert.equal(documents.length, docsBefore);
        assert.equal(removedJobs.length, 1);

        // Single upload controller check while deleting -> 409
        const mockRes = makeMockRes();
        await uploadDocument(
            {
                file: { originalname: "late.pdf", buffer: Buffer.from("pdf") },
                params: { workspaceId: String(wsA1) },
                user: { userId: String(userA) }
            },
            mockRes
        );
        assert.equal(mockRes.statusCode, 409);
    });

    it("worker cleans up newly stored Pinecone vectors if workspace deletion began mid-upsert", async () => {
        const cleanedDocs = [];
        const ws = workspaces.find((w) => String(w._id) === String(wsA1));

        const result = await processDocumentIndexingJob(
            { documentId: docA1 },
            {
                documentModel,
                workspaceModel,
                generateDocumentEmbeddings: async () => [{ chunkIndex: 0, text: "hello", embedding: [0.1] }],
                storeDocumentChunks: async () => {
                    // Simulate workspace deletion starting during Pinecone upsert network call
                    ws.isDeleting = true;
                    return { storedCount: 1 };
                },
                deleteDocumentVectors: async (id) => {
                    cleanedDocs.push(String(id));
                }
            }
        );

        assert.equal(result.skipped, true);
        assert.equal(result.cleanedUp, true);
        assert.deepEqual(cleanedDocs, [String(docA1)]);
        const docAfter = documents.find((d) => String(d._id) === String(docA1));
        assert.notEqual(docAfter.embeddingStatus, "completed");
    });

    it("rejects chat rename with 409 while workspace deletion is in progress", async () => {
        workspaces[0].isDeleting = true;
        const mockRes = makeMockRes();

        await renameChat(
            {
                params: { chatId: String(chatA1) },
                user: { userId: String(userA) },
                body: { title: "New Title" }
            },
            mockRes
        );

        assert.equal(mockRes.statusCode, 409);
        assert.equal(chats.find((c) => String(c._id) === String(chatA1)).title, "Chat A1");
    });

    it("completes partial failure retry cleanly, removes jobs before vectors, preserves Usage & other workspaces", async () => {
        let attempts = 0;
        const events = [];
        const deps = {
            getDocJobState: async () => "waiting",
            removeDocumentJob: async (id) => {
                events.push(`remove-doc-job:${id}`);
                return { removed: true, state: "waiting" };
            },
            removeChatSummaryJob: async (id) => {
                events.push(`remove-summary-job:${id}`);
                return { removed: true, state: "waiting" };
            },
            deleteDocumentVectors: async (id) => {
                events.push(`delete-vectors:${id}`);
                attempts += 1;
                if (attempts === 1) throw new Error("Transient Pinecone outage");
            }
        };

        await assert.rejects(
            () => deleteWorkspaceCascade({ workspaceId: wsA1, userId: userA, deps }),
            /Transient Pinecone outage/
        );
        assert.equal(workspaces.find((w) => String(w._id) === String(wsA1)).isDeleting, true);
        assert.equal(documents.length, 3);

        const result = await deleteWorkspaceCascade({ workspaceId: wsA1, userId: userA, deps });
        assert.deepEqual(result, {
            workspaceId: String(wsA1),
            deletedCounts: { documents: 1, chats: 1, messages: 2 }
        });

        assert.ok(events.indexOf(`remove-doc-job:${docA1}`) < events.indexOf(`delete-vectors:${docA1}`));
        assert.ok(workspaces.some((w) => String(w._id) === String(wsA2)));
        assert.ok(workspaces.some((w) => String(w._id) === String(wsB1)));

        const usageRes = await fetch(`${baseUrl}/api/usage/summary`, {
            headers: { "x-user-id": String(userA) }
        });
        assert.equal(usageRes.status, 200);
        const deletedRow = (await usageRes.json()).byWorkspace.find(
            (r) => r.workspaceId === String(wsA1)
        );
        assert.equal(deletedRow.workspaceName, "Deleted workspace");
        assert.equal(deletedRow.totalTokens, 150);
    });
});
