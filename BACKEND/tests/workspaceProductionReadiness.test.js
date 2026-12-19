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
const { acquireWorkspaceIndexingToken } = await importBackend(
    "src/services/redisLock.service.js"
);
const {
    enqueuePendingVectorCleanup,
    hasUnresolvedVectorCleanups,
    processPendingTurnRollbacks,
    processPendingVectorCleanups
} = await importBackend("src/services/vectorCleanupReconciliation.service.js");
const { processDocumentIndexingJob } = await importBackend(
    "src/services/documentIndexingJob.service.js"
);
const { deleteWorkspaceCascade } = await importBackend(
    "src/services/workspaceCleanup.service.js"
);
const { recordUsage } = await importBackend("src/services/usage.service.js");
const { persistCompletedTurn } = await importBackend(
    "src/controllers/ai.controller.js"
);
const { processSingleUploadedFile, retryDocumentIndexing } = await importBackend(
    "src/controllers/document.controller.js"
);

// In-memory Redis mock
let redisReadyState = true;
let failEvalError = null;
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
    if (failEvalError) throw failEvalError;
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
    throw new Error(`Unsupported Lua script: ${script}`);
};

// In-memory collections
let workspaces = [];
let documents = [];
let chats = [];
let messages = [];
let usages = [];
let vectorCleanups = [];
let turnRollbacks = [];

const oid = () => new mongoose.Types.ObjectId();

const matches = (doc, query = {}) =>
    Object.entries(query).every(([k, cond]) => {
        if (k === "$or" && Array.isArray(cond)) {
            return cond.some((subQuery) => matches(doc, subQuery));
        }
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
            if ("$lte" in cond)
                return new Date(val).getTime() <= new Date(cond.$lte).getTime();
        }
        return String(val) === String(cond);
    });

const wrapQuery = (getValue) => {
    const q = {
        select() { return q; },
        sort() { return q; },
        lean() { return Promise.resolve(getValue()); },
        then(onFulfilled, onRejected) {
            return Promise.resolve(getValue()).then(onFulfilled, onRejected);
        },
        catch(onRejected) {
            return Promise.resolve(getValue()).catch(onRejected);
        }
    };
    return q;
};

workspaceModel.findOne = (q) => wrapQuery(() => workspaces.find((w) => matches(w, q)) || null);
workspaceModel.findById = (id) => wrapQuery(() => workspaces.find((w) => String(w._id) === String(id)) || null);
workspaceModel.findOneAndUpdate = (q, update) =>
    wrapQuery(() => {
        const item = workspaces.find((w) => matches(w, q));
        if (!item) return null;
        if (update?.$set) Object.assign(item, update.$set);
        return { ...item };
    });
workspaceModel.deleteOne = async (q) => {
    const idx = workspaces.findIndex((w) => matches(w, q));
    if (idx >= 0) { workspaces.splice(idx, 1); return { deletedCount: 1 }; }
    return { deletedCount: 0 };
};

let deleteDocHook = null;
documentModel.find = (q) => wrapQuery(() => documents.filter((d) => matches(d, q)));
documentModel.findById = (id) => wrapQuery(() => documents.find((d) => String(d._id) === String(id)) || null);
documentModel.findOne = (q) => wrapQuery(() => documents.find((d) => matches(d, q)) || null);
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
    if (deleteDocHook) await deleteDocHook(q);
    const idx = documents.findIndex((d) => matches(d, q));
    if (idx >= 0) { documents.splice(idx, 1); return { deletedCount: 1 }; }
    return { deletedCount: 0 };
};
documentModel.deleteMany = async (q) => {
    const before = documents.length;
    documents = documents.filter((d) => !matches(d, q));
    return { deletedCount: before - documents.length };
};

let chatDeleteHook = null;
let msgDeleteHook = null;
let usageDeleteHook = null;
let usageCreateHook = null;

chatModel.find = (q) => wrapQuery(() => chats.filter((c) => matches(c, q)));
chatModel.findOne = (q) => wrapQuery(() => chats.find((c) => matches(c, q)) || null);
chatModel.create = async (data) => {
    const c = { _id: oid(), ...data, lastMessageAt: new Date("2026-01-01T00:00:00Z"), async save() { return this; } };
    chats.push(c);
    return c;
};
chatModel.findOneAndUpdate = (q, update) =>
    wrapQuery(() => {
        const item = chats.find((c) => matches(c, q));
        if (!item) return null;
        if (update?.$set) Object.assign(item, update.$set);
        return { ...item };
    });
chatModel.deleteOne = async (q) => {
    if (chatDeleteHook) await chatDeleteHook(q);
    const idx = chats.findIndex((c) => matches(c, q));
    if (idx >= 0) { chats.splice(idx, 1); return { deletedCount: 1 }; }
    return { deletedCount: 0 };
};
chatModel.deleteMany = async (q) => {
    const before = chats.length;
    chats = chats.filter((c) => !matches(c, q));
    return { deletedCount: before - chats.length };
};

messageModel.create = async (data) => {
    const m = { _id: oid(), ...data };
    messages.push(m);
    return m;
};
messageModel.deleteMany = async (q) => {
    if (msgDeleteHook) await msgDeleteHook(q);
    const before = messages.length;
    messages = messages.filter((m) => !matches(m, q));
    return { deletedCount: before - messages.length };
};
messageModel.countDocuments = async (q) => messages.filter((m) => matches(m, q)).length;

usageModel.create = async (data) => {
    if (data.idempotencyKey && usages.some((u) => u.idempotencyKey === data.idempotencyKey)) {
        const dup = new Error("E11000 duplicate key");
        dup.code = 11000;
        throw dup;
    }
    const u = { _id: oid(), ...data };
    usages.push(u);
    if (usageCreateHook) await usageCreateHook(u);
    return u;
};
usageModel.findOne = (q) => wrapQuery(() => usages.find((u) => matches(u, q)) || null);
usageModel.deleteOne = async (q) => {
    if (usageDeleteHook) await usageDeleteHook(q);
    const idx = usages.findIndex((u) => matches(u, q));
    if (idx >= 0) { usages.splice(idx, 1); return { deletedCount: 1 }; }
    return { deletedCount: 0 };
};

const bindOutboxMock = (Model, getList) => {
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
            if (update?.$inc) {
                for (const [k, v] of Object.entries(update.$inc)) {
                    item[k] = (item[k] || 0) + v;
                }
            }
            return { ...item };
        });
    Model.countDocuments = async (q) => getList().filter((r) => matches(r, q)).length;
};

bindOutboxMock(PendingVectorCleanup, () => vectorCleanups);
bindOutboxMock(PendingTurnRollback, () => turnRollbacks);

const userA = oid();
let wsA;
let docA;

beforeEach(() => {
    redisReadyState = true;
    failEvalError = null;
    deleteDocHook = null;
    chatDeleteHook = null;
    msgDeleteHook = null;
    usageDeleteHook = null;
    usageCreateHook = null;
    redisKv.clear();
    redisHashes.clear();
    redisTtls.clear();

    wsA = oid();
    docA = oid();
    workspaces = [{ _id: wsA, name: "Alpha", owner: userA, isDeleting: false, deletionStartedAt: null }];
    documents = [{ _id: docA, workspace: wsA, owner: userA, name: "a.pdf", extractedText: "hello world", embeddingStatus: "pending" }];
    chats = [];
    messages = [];
    usages = [];
    vectorCleanups = [];
    turnRollbacks = [];
});

describe("Production-readiness fixes (mocked services)", () => {
    it("1a. indexing lease detects renewal failure, marks lost=true, stops renewing, and assertHeld() throws 409", async () => {
        const lease = await acquireWorkspaceIndexingToken({
            workspaceId: wsA,
            heartbeatMs: 25
        });
        assert.equal(lease.lost, false);

        // Simulate Redis renewal failure
        failEvalError = new Error("Redis write timeout");
        await new Promise((r) => setTimeout(r, 60));

        assert.equal(lease.lost, true);
        assert.throws(() => lease.assertHeld(), (err) => err.statusCode === 409);

        // Subsequent heartbeat must not fire after ownership loss
        assert.equal(lease.triggerHeartbeat(), null);

        await lease.release();
    });

    it("1b. worker stops before embed/upsert when lease ownership is lost, and flags reconciliation if lost during upsert", async () => {
        let embedCalled = false;
        let upsertCalled = false;

        // Lost before embedding
        const lostLeaseBeforeEmbed = {
            lost: true,
            assertHeld() { throw Object.assign(new Error("lease lost"), { statusCode: 409 }); },
            release: async () => {}
        };
        await assert.rejects(
            () =>
                processDocumentIndexingJob(
                    { documentId: docA },
                    {
                        documentModel,
                        workspaceModel,
                        acquireWorkspaceIndexingToken: async () => lostLeaseBeforeEmbed,
                        generateDocumentEmbeddings: async () => { embedCalled = true; return []; },
                        storeDocumentChunks: async () => { upsertCalled = true; return { storedCount: 0 }; }
                    }
                ),
            (err) => err.statusCode === 409
        );
        assert.equal(embedCalled, false);
        assert.equal(upsertCalled, false);

        // Lost during upsert -> persists delayed reconciliation & does NOT mark completed
        let leaseLost = false;
        const leaseLostDuringUpsert = {
            get lost() { return leaseLost; },
            assertHeld() { if (leaseLost) throw Object.assign(new Error("lease lost during upsert"), { statusCode: 409 }); },
            release: async () => {}
        };
        await assert.rejects(
            () =>
                processDocumentIndexingJob(
                    { documentId: docA },
                    {
                        documentModel,
                        workspaceModel,
                        acquireWorkspaceIndexingToken: async () => leaseLostDuringUpsert,
                        generateDocumentEmbeddings: async () => [{ chunkIndex: 0, text: "x", embedding: [0.1] }],
                        storeDocumentChunks: async () => {
                            leaseLost = true;
                            return { storedCount: 1 };
                        }
                    }
                ),
            (err) => err.statusCode === 409
        );
        assert.notEqual(documents[0].embeddingStatus, "completed");
        assert.equal(vectorCleanups.length, 1);
        assert.equal(vectorCleanups[0].status, "pending");
    });

    it("2. durable PendingVectorCleanup retains failed cleanups across retries and drains them once Pinecone recovers", async () => {
        // First workspace delete attempt fails on Pinecone -> record stays failed, doc & workspace remain
        await assert.rejects(
            () =>
                deleteWorkspaceCascade({
                    workspaceId: wsA,
                    userId: userA,
                    deps: {
                        getDocJobState: async () => "not-found",
                        removeDocumentJob: async () => ({ removed: false, state: "not-found" }),
                        removeChatSummaryJob: async () => ({ removed: false, state: "not-found" }),
                        deleteDocumentVectors: async () => { throw new Error("Pinecone 503"); }
                    }
                }),
            /Pinecone 503/
        );
        assert.equal(await hasUnresolvedVectorCleanups({ workspaceId: wsA }), true);
        assert.equal(vectorCleanups[0].status, "failed");
        assert.equal(documents.length, 1);
        assert.equal(workspaces.length, 1);

        // Background reconciliation worker retries after backoff window
        vectorCleanups[0].reconcileAfter = new Date(Date.now() - 1000);
        const deletedIds = [];
        const recResult = await processPendingVectorCleanups({
            deleteVectorsFn: async (id) => { deletedIds.push(id); }
        });
        assert.deepEqual(recResult, { processed: 1, completed: 1, skippedActive: 0, failed: 0 });
        assert.deepEqual(deletedIds, [String(docA)]);
        assert.equal(vectorCleanups[0].status, "completed");
        assert.equal(await hasUnresolvedVectorCleanups({ workspaceId: wsA }), false);

        // Re-enqueueing after a late Pinecone write re-opens the completed record cleanly
        await enqueuePendingVectorCleanup({
            documentId: docA,
            workspaceId: wsA,
            reason: "late_write"
        });
        assert.equal(vectorCleanups.length, 1);
        assert.equal(vectorCleanups[0].status, "pending");

        // Workspace deletion refuses to complete while unresolved cleanup records exist
        await assert.rejects(
            () =>
                deleteWorkspaceCascade({
                    workspaceId: wsA,
                    userId: userA,
                    deps: {
                        getDocJobState: async () => "not-found",
                        removeDocumentJob: async () => ({ removed: false, state: "not-found" }),
                        removeChatSummaryJob: async () => ({ removed: false, state: "not-found" }),
                        deleteDocumentVectors: async () => {},
                        hasUnresolvedVectorCleanups: async () => true
                    }
                }),
            (err) => err.statusCode === 503
        );
        assert.equal(workspaces.length, 1);
    });

    it("3a. usage idempotencyKey prevents duplicate Usage records on retry", async () => {
        const key = "turn:fixed-test-key";
        const first = await recordUsage({
            userId: userA,
            workspaceId: wsA,
            promptTokens: 10,
            completionTokens: 5,
            totalTokens: 15,
            idempotencyKey: key
        });
        const second = await recordUsage({
            userId: userA,
            workspaceId: wsA,
            promptTokens: 10,
            completionTokens: 5,
            totalTokens: 15,
            idempotencyKey: key
        });
        assert.equal(usages.length, 1);
        assert.equal(String(first._id), String(second._id));
    });

    it("3b. persistCompletedTurn logs rollback failures, preserves original error, and persists PendingTurnRollback for recovery", async () => {
        // Simulate rollback failures on usage_delete_by_key (ack lost), messages_delete, and chat_delete
        usageDeleteHook = async () => { throw new Error("usage delete boom"); };
        msgDeleteHook = async () => { throw new Error("msg delete boom"); };
        chatDeleteHook = async () => { throw new Error("chat delete boom"); };

        let caughtErr;
        try {
            await persistCompletedTurn({
                userId: userA,
                workspaceId: wsA,
                isNewChat: true,
                existingChat: null,
                trimmedQuestion: "Hello",
                generatedTitle: "New Chat",
                answer: "World",
                sources: [],
                usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
                requestType: "chat",
                durationMs: 15,
                deps: {
                    recordUsage: async (args) => {
                        // Simulate commit succeeding, ack lost (returns null!)
                        await usageModel.create(args);
                        workspaces[0].isDeleting = true;
                        return null;
                    }
                }
            });
        } catch (err) {
            caughtErr = err;
        }

        assert.equal(caughtErr.statusCode, 409);
        assert.equal(caughtErr.rollbackFailures.length, 3);
        assert.equal(turnRollbacks.length, 1);
        assert.equal(turnRollbacks[0].status, "pending");
        assert.ok(turnRollbacks[0].usageIdempotencyKey);

        // Recover once DB is healthy again
        usageDeleteHook = null;
        msgDeleteHook = null;
        chatDeleteHook = null;
        const recovered = await processPendingTurnRollbacks();
        assert.deepEqual(recovered, { processed: 1, completed: 1, failed: 0 });
        assert.equal(usages.length, 0);
        assert.equal(messages.length, 0);
        assert.equal(chats.length, 0);
        assert.equal(turnRollbacks[0].status, "completed");
    });

    it("4. failed post-enqueue job removal or doc delete during upload abort persists durable cleanup record", async () => {
        const ws = workspaces[0];
        deleteDocHook = async () => { throw new Error("doc delete failed"); };

        const outcome = await processSingleUploadedFile({
            file: { originalname: "abort.pdf", buffer: Buffer.from("pdf"), size: 10 },
            workspace: ws,
            userId: userA,
            deps: {
                extractPdfContent: async () => ({ extractedText: "Readable text", totalPages: 1, pages: [] }),
                enqueueDocumentIndexing: async () => {
                    ws.isDeleting = true;
                },
                removeDocumentJob: async () => {
                    throw new Error("Redis job remove failed");
                }
            }
        });

        assert.equal(outcome.ok, false);
        assert.equal(outcome.statusCode, 409);
        assert.equal(vectorCleanups.length, 1);
        assert.equal(vectorCleanups[0].status, "pending");
        assert.equal(vectorCleanups[0].reason, "upload_abort_post_enqueue_cleanup");
    });

    it("4b. retryDocumentIndexing pre-enqueue race reverts document to failed and returns 409", async () => {
        documents[0].embeddingStatus = "failed";
        let findCalls = 0;
        const origFindOne = workspaceModel.findOne;
        workspaceModel.findOne = (q) =>
            wrapQuery(() => {
                findCalls += 1;
                const w = workspaces.find((item) => matches(item, q)) || null;
                // Flip isDeleting right before pre-enqueue check
                if (findCalls >= 2 && w) w.isDeleting = true;
                return w;
            });

        const res = {
            statusCode: 200,
            body: null,
            status(c) { this.statusCode = c; return this; },
            json(p) { this.body = p; return this; }
        };

        try {
            await retryDocumentIndexing(
                { params: { documentId: String(docA) }, user: { userId: String(userA) } },
                res
            );
        } finally {
            workspaceModel.findOne = origFindOne;
        }

        assert.equal(res.statusCode, 409);
        assert.equal(documents[0].embeddingStatus, "failed");
    });
});
