import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

process.env.PINECONE_API_KEY = "test-pinecone-key";
process.env.PINECONE_INDEX_HOST = "https://pinecone-test.invalid";

const backendRoot = path.resolve("BACKEND");
const importBackend = (relPath) =>
    import(pathToFileURL(path.join(backendRoot, relPath)).href);

const { default: mongoose } = await importBackend(
    "node_modules/mongoose/index.js"
);
const { default: Usage } = await importBackend("src/models/usage.model.js");
const { default: PendingVectorCleanup } = await importBackend(
    "src/models/pendingVectorCleanup.model.js"
);
const { default: PendingTurnRollback } = await importBackend(
    "src/models/pendingTurnRollback.model.js"
);
const {
    LEASE_LOSS_CLEANUP_REASON,
    enqueuePendingTurnRollback,
    enqueuePendingVectorCleanup,
    markVectorCleanupCompleted,
    markVectorCleanupFailed,
    processPendingTurnRollbacks,
    processPendingVectorCleanups,
    startReconciliationLoop
} = await importBackend("src/services/vectorCleanupReconciliation.service.js");

const oid = () => new mongoose.Types.ObjectId();

const matches = (doc, query = {}) =>
    Object.entries(query).every(([k, cond]) => {
        if (k === "$or" && Array.isArray(cond)) {
            return cond.some((sub) => matches(doc, sub));
        }
        const val = doc[k];
        if (
            cond &&
            typeof cond === "object" &&
            !mongoose.isValidObjectId(cond) &&
            !(cond instanceof Date)
        ) {
            if ("$in" in cond)
                return cond.$in.some((item) => String(item) === String(val));
            if ("$lte" in cond)
                return new Date(val).getTime() <= new Date(cond.$lte).getTime();
        }
        return String(val) === String(cond);
    });

const makeModelMock = (getList) => ({
    findOneAndUpdate: async (q, update, opts = {}) => {
        const list = getList();
        let item = list.find((r) => matches(r, q));
        if (!item && opts.upsert) {
            item = {
                _id: oid(),
                ...(update?.$setOnInsert || {}),
                ...(update?.$set || {})
            };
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
    },
    findById: (id) => ({
        select: async () =>
            getList().find((r) => String(r._id) === String(id)) || null
    }),
    countDocuments: async (q) => getList().filter((r) => matches(r, q)).length
});

let cleanups = [];
let docs = [];
let workspaces = [];
let cleanupModel;
let docModel;
let wsModel;

beforeEach(() => {
    cleanups = [];
    docs = [];
    workspaces = [];
    cleanupModel = makeModelMock(() => cleanups);
    docModel = makeModelMock(() => docs);
    wsModel = makeModelMock(() => workspaces);
});

describe("Reconciliation safety, stale claim recovery & index definitions (mocked)", () => {
    it("1. temporary lease loss on an active document does NOT delete valid Pinecone vectors", async () => {
        const wsId = oid();
        const docId = oid();
        workspaces.push({ _id: wsId, isDeleting: false });
        docs.push({ _id: docId, workspace: wsId, embeddingStatus: "completed" });

        await enqueuePendingVectorCleanup({
            documentId: docId,
            workspaceId: wsId,
            reason: LEASE_LOSS_CLEANUP_REASON,
            model: cleanupModel
        });

        const deleted = [];
        const res = await processPendingVectorCleanups({
            model: cleanupModel,
            docModel,
            wsModel,
            deleteVectorsFn: async (id) => { deleted.push(String(id)); }
        });

        assert.deepEqual(deleted, []);
        assert.equal(res.skippedActive, 1);
        assert.equal(res.completed, 1);
        assert.equal(cleanups[0].status, "completed");
        assert.equal(cleanups[0].lockedBy, null);
    });

    it("2. cleanup for a deleting workspace STILL deletes vectors even if reason was lease loss", async () => {
        const wsId = oid();
        const docId = oid();
        workspaces.push({ _id: wsId, isDeleting: true });
        docs.push({ _id: docId, workspace: wsId, embeddingStatus: "processing" });

        await enqueuePendingVectorCleanup({
            documentId: docId,
            workspaceId: wsId,
            reason: LEASE_LOSS_CLEANUP_REASON,
            model: cleanupModel
        });

        const deleted = [];
        const res = await processPendingVectorCleanups({
            model: cleanupModel,
            docModel,
            wsModel,
            deleteVectorsFn: async (id) => { deleted.push(String(id)); }
        });

        assert.deepEqual(deleted, [String(docId)]);
        assert.equal(res.skippedActive, 0);
        assert.equal(cleanups[0].status, "completed");
    });

    it("3. cleanup for a missing document STILL removes vectors", async () => {
        const wsId = oid();
        const docId = oid();

        await enqueuePendingVectorCleanup({
            documentId: docId,
            workspaceId: wsId,
            reason: LEASE_LOSS_CLEANUP_REASON,
            model: cleanupModel
        });

        const deleted = [];
        await processPendingVectorCleanups({
            model: cleanupModel,
            docModel,
            wsModel,
            deleteVectorsFn: async (id) => { deleted.push(String(id)); }
        });

        assert.deepEqual(deleted, [String(docId)]);
        assert.equal(cleanups[0].status, "completed");
    });

    it("4. late writes after workspace deletion re-open completed cleanup records idempotently", async () => {
        const wsId = oid();
        const docId = oid();

        await enqueuePendingVectorCleanup({
            documentId: docId,
            workspaceId: wsId,
            reason: "workspace_delete",
            model: cleanupModel
        });
        await processPendingVectorCleanups({
            model: cleanupModel,
            docModel,
            wsModel,
            deleteVectorsFn: async () => {}
        });
        assert.equal(cleanups[0].status, "completed");

        // Re-enqueue simulates late Pinecone write requiring another reconciliation pass
        await enqueuePendingVectorCleanup({
            documentId: docId,
            workspaceId: wsId,
            reason: "late_write",
            model: cleanupModel
        });
        assert.equal(cleanups.length, 1); // no duplicate record created
        assert.equal(cleanups[0].status, "pending");

        const deleted = [];
        await processPendingVectorCleanups({
            model: cleanupModel,
            docModel,
            wsModel,
            deleteVectorsFn: async (id) => { deleted.push(String(id)); }
        });
        assert.deepEqual(deleted, [String(docId)]);
        assert.equal(cleanups[0].status, "completed");
    });

    it("5. failed cleanup remains retryable with exponential backoff and stale processing records are reclaimed", async () => {
        const wsId = oid();
        const docId = oid();

        await enqueuePendingVectorCleanup({
            documentId: docId,
            workspaceId: wsId,
            reason: "workspace_delete",
            model: cleanupModel
        });

        // Attempt 1 fails -> status becomes "failed" with future reconcileAfter
        const failRes = await processPendingVectorCleanups({
            model: cleanupModel,
            docModel,
            wsModel,
            deleteVectorsFn: async () => { throw new Error("Pinecone 503"); }
        });
        assert.equal(failRes.failed, 1);
        assert.equal(cleanups[0].status, "failed");
        assert.equal(cleanups[0].lockedBy, null);
        assert.ok(cleanups[0].reconcileAfter.getTime() > Date.now());

        // Simulate a crashed worker leaving record stuck in `processing` past stale cutoff
        cleanups[0].status = "processing";
        cleanups[0].lockedBy = "dead-worker";
        cleanups[0].processingStartedAt = new Date(Date.now() - 10 * 60_000);

        const deleted = [];
        const reclaimRes = await processPendingVectorCleanups({
            model: cleanupModel,
            docModel,
            wsModel,
            staleProcessingMs: 60_000,
            workerId: "healthy-worker",
            deleteVectorsFn: async (id) => { deleted.push(String(id)); }
        });
        assert.equal(reclaimRes.completed, 1);
        assert.deepEqual(deleted, [String(docId)]);
        assert.equal(cleanups[0].status, "completed");

        // Freshly claimed processing record MUST NOT be stolen by another worker
        cleanups[0].status = "processing";
        cleanups[0].lockedBy = "other-live-worker";
        cleanups[0].processingStartedAt = new Date();
        const skipRes = await processPendingVectorCleanups({
            model: cleanupModel,
            docModel,
            wsModel,
            staleProcessingMs: 60_000,
            workerId: "second-worker",
            deleteVectorsFn: async () => {
                throw new Error("must not steal live processing record");
            }
        });
        assert.equal(skipRes.processed, 0);
    });

    it("6. reconciliation loop isolates errors and awaits in-flight pass on graceful shutdown", async () => {
        let vectorCalls = 0;
        let rollbackCalls = 0;
        let finishInFlight;
        let started;
        const startedPromise = new Promise((r) => { started = r; });

        const loop = startReconciliationLoop({
            intervalMs: 60_000,
            runVectorCleanups: async () => {
                vectorCalls += 1;
                if (vectorCalls === 1) throw new Error("transient vector error");
                started();
                await new Promise((r) => { finishInFlight = r; });
            },
            runTurnRollbacks: async () => {
                rollbackCalls += 1;
            }
        });

        // Wait for startup pass (vector threw, rollback MUST STILL have run!)
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(vectorCalls, 1);
        assert.equal(rollbackCalls, 1);

        // Start a second pass and call stop() while it is in flight
        const runPromise = loop.runOnce();
        await startedPromise;
        // Overlapping call must reuse in-flight promise (not launch a 3rd run)
        loop.runOnce();
        assert.equal(vectorCalls, 2);

        let stoppedDone = false;
        const stopPromise = loop.stop().then(() => { stoppedDone = true; });
        await Promise.resolve();
        assert.equal(stoppedDone, false, "stop() must await in-flight cleanup");

        finishInFlight();
        await Promise.all([runPromise, stopPromise]);
        assert.equal(stoppedDone, true);
    });

    it("7. schema declares unique indexes safely (partialFilterExpression on Usage.idempotencyKey)", () => {
        const usageIndexes = Usage.schema.indexes();
        const idempIdx = usageIndexes.find(([fields]) => fields.idempotencyKey === 1);
        assert.ok(idempIdx, "Usage schema must index idempotencyKey");
        assert.equal(idempIdx[1].unique, true);
        assert.deepEqual(idempIdx[1].partialFilterExpression, {
            idempotencyKey: { $type: "string" }
        });

        assert.equal(PendingVectorCleanup.schema.path("cleanupKey").options.unique, true);
        assert.equal(PendingTurnRollback.schema.path("recoveryKey").options.unique, true);

        const cleanupIndexes = PendingVectorCleanup.schema.indexes();
        assert.ok(
            cleanupIndexes.some(
                ([fields]) => fields.status === 1 && fields.processingStartedAt === 1
            ),
            "PendingVectorCleanup schema must index status + processingStartedAt for stale recovery"
        );
    });

    it("8. reconciliation findOneAndUpdate calls use returnDocument: 'after' instead of deprecated new option", async () => {
        const capturedOpts = [];
        const wrapOpts = (model) => {
            const orig = model.findOneAndUpdate;
            return {
                ...model,
                findOneAndUpdate: async (q, update, opts = {}) => {
                    capturedOpts.push(opts);
                    return orig(q, update, opts);
                }
            };
        };

        const docId = oid();
        const wsId = oid();
        const userId = oid();
        const rollbacks = [];
        const wrappedCleanupModel = wrapOpts(cleanupModel);
        const wrappedRollbackModel = wrapOpts(makeModelMock(() => rollbacks));

        await enqueuePendingVectorCleanup({
            documentId: docId,
            workspaceId: wsId,
            reason: "workspace_deleting",
            model: wrappedCleanupModel
        });
        await processPendingVectorCleanups({
            model: wrappedCleanupModel,
            docModel,
            wsModel,
            deleteVectorsFn: async () => {}
        });
        await markVectorCleanupFailed({
            documentId: docId,
            error: new Error("transient"),
            model: wrappedCleanupModel
        });
        await markVectorCleanupCompleted({
            documentId: docId,
            model: wrappedCleanupModel
        });
        await enqueuePendingTurnRollback({
            turnId: "turn-1",
            workspaceId: wsId,
            userId,
            chatId: oid(),
            model: wrappedRollbackModel
        });
        await processPendingTurnRollbacks({
            rollbackModel: wrappedRollbackModel,
            usageModel: { deleteOne: async () => ({}) },
            messageModel: { deleteMany: async () => ({}) },
            chatModel: { deleteOne: async () => ({}), findOneAndUpdate: async () => null }
        });

        assert.ok(capturedOpts.length >= 6);
        let afterCount = 0;
        for (const opts of capturedOpts) {
            assert.equal(
                "new" in opts,
                false,
                `unexpected deprecated new option: ${JSON.stringify(opts)}`
            );
            if ("returnDocument" in opts) {
                assert.equal(opts.returnDocument, "after");
                afterCount += 1;
            }
        }
        assert.ok(afterCount >= 6);
    });
});
