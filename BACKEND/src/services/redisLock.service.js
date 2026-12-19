import { randomUUID } from "node:crypto";
import redisClient from "../config/redis.js";

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
`;

const RENEW_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("expire", KEYS[1], tonumber(ARGV[2]))
else
    return 0
end
`;

// Atomically register/refresh a lease field in a Redis HASH and extend the hash TTL
const REGISTER_LEASE_LUA = `
redis.call("hset", KEYS[1], ARGV[1], ARGV[2])
redis.call("expire", KEYS[1], tonumber(ARGV[3]))
return 1
`;

export const createHttpError = (statusCode, message) => {
    const err = new Error(message);
    err.statusCode = statusCode;
    return err;
};

/**
 * Atomic compare-and-delete lock release.
 * Only deletes the key if the stored token matches `lockToken`.
 */
export const releaseLockAtomic = async ({
    lockKey,
    lockToken,
    client = redisClient
}) => {
    if (!lockKey || !lockToken || !client?.isReady) {
        return false;
    }

    const result = await client.eval(RELEASE_LOCK_LUA, {
        keys: [lockKey],
        arguments: [String(lockToken)]
    });

    return Number(result) === 1;
};

/**
 * Atomic compare-and-EXPIRE lock renewal.
 * Only extends TTL if the stored token matches `lockToken`.
 */
export const renewLockAtomic = async ({
    lockKey,
    lockToken,
    ttlSeconds,
    client = redisClient
}) => {
    if (!lockKey || !lockToken || !client?.isReady) {
        return false;
    }

    const result = await client.eval(RENEW_LOCK_LUA, {
        keys: [lockKey],
        arguments: [String(lockToken), String(ttlSeconds)]
    });

    return Number(result) === 1;
};

/**
 * Acquires a Redis distributed lock with periodic heartbeat renewal.
 * Throws 503 if Redis is not ready when `failClosed` is true.
 */
export const acquireRenewableLock = async ({
    lockKey,
    ttlSeconds = 120,
    renewIntervalMs = 30_000,
    failClosed = true,
    client = redisClient
}) => {
    if (!client?.isReady) {
        if (failClosed) {
            throw createHttpError(
                503,
                "Coordination service temporarily unavailable. Please try again shortly."
            );
        }
        return {
            acquired: true,
            lockKey: null,
            lockToken: null,
            lost: false,
            stopHeartbeat: () => {},
            release: async () => false,
            assertHeld: () => {}
        };
    }

    const lockToken = randomUUID();
    const setResult = await client.set(lockKey, lockToken, {
        NX: true,
        EX: ttlSeconds
    });

    if (setResult !== "OK") {
        return {
            acquired: false,
            lockKey,
            lockToken: null,
            lost: false,
            stopHeartbeat: () => {},
            release: async () => false,
            assertHeld: () => {
                throw createHttpError(409, "Operation lock is not held.");
            }
        };
    }

    let lost = false;
    let stopped = false;
    let renewInFlight = null;

    const timer = setInterval(() => {
        if (stopped || lost || renewInFlight) return;
        renewInFlight = renewLockAtomic({
            lockKey,
            lockToken,
            ttlSeconds,
            client
        })
            .then((ok) => {
                if (!ok) {
                    lost = true;
                    clearInterval(timer);
                }
            })
            .catch((err) => {
                console.error("Redis lock renewal error:", err.message);
                lost = true;
                clearInterval(timer);
            })
            .finally(() => {
                renewInFlight = null;
            });
    }, renewIntervalMs);

    if (typeof timer.unref === "function") {
        timer.unref();
    }

    const stopHeartbeat = () => {
        stopped = true;
        clearInterval(timer);
    };

    const assertHeld = () => {
        if (lost) {
            throw createHttpError(
                409,
                "Workspace deletion lock was lost. Cleanup stopped safely; please retry."
            );
        }
    };

    const release = async () => {
        stopHeartbeat();
        if (renewInFlight) {
            await renewInFlight.catch(() => {});
        }
        try {
            return await releaseLockAtomic({ lockKey, lockToken, client });
        } catch (err) {
            console.error("Redis lock release error:", err.message);
            return false;
        }
    };

    return {
        acquired: true,
        lockKey,
        lockToken,
        get lost() {
            return lost;
        },
        stopHeartbeat,
        assertHeld,
        release
    };
};

/* -------------------------------------------------------------------------- */
/*  Race-safe Redis HASH lease helper (for workspace streams & indexing jobs) */
/* -------------------------------------------------------------------------- */
const STREAM_HASH_PREFIX = "active:workspace:streams:";
const INDEXING_HASH_PREFIX = "active:workspace:indexing:";
const DEFAULT_LEASE_TTL_MS = 90_000;
const DEFAULT_HASH_TTL_SECONDS = 120;
const DEFAULT_HEARTBEAT_MS = 30_000;

export const getWorkspaceStreamHashKey = (workspaceId) =>
    `${STREAM_HASH_PREFIX}${String(workspaceId)}`;

export const getWorkspaceIndexingHashKey = (workspaceId) =>
    `${INDEXING_HASH_PREFIX}${String(workspaceId)}`;

const writeLeaseAtomic = async ({
    key,
    token,
    expiresAt,
    hashTtlSeconds,
    client
}) => {
    await client.eval(REGISTER_LEASE_LUA, {
        keys: [key],
        arguments: [String(token), String(expiresAt), String(hashTtlSeconds)]
    });
};

const acquireHashLease = async ({
    key,
    ttlMs = DEFAULT_LEASE_TTL_MS,
    heartbeatMs = DEFAULT_HEARTBEAT_MS,
    client = redisClient,
    label = "workspace lease"
}) => {
    if (!key) {
        throw createHttpError(400, "Workspace ID is required");
    }

    if (!client?.isReady) {
        throw createHttpError(
            503,
            "Coordination service temporarily unavailable. Please try again shortly."
        );
    }

    const token = randomUUID();
    const hashTtlSeconds = Math.max(
        DEFAULT_HASH_TTL_SECONDS,
        Math.ceil(ttlMs / 1000) + 30
    );

    const writeExpiry = async () => {
        if (!client?.isReady) {
            throw createHttpError(
                503,
                "Coordination service temporarily unavailable."
            );
        }
        const expiresAt = Date.now() + ttlMs;
        await writeLeaseAtomic({
            key,
            token,
            expiresAt,
            hashTtlSeconds,
            client
        });
    };

    try {
        await writeExpiry();
    } catch (error) {
        if (error.statusCode === 503) throw error;
        console.error(`Failed to register ${label}:`, error.message);
        throw createHttpError(
            503,
            "Coordination service temporarily unavailable. Please try again shortly."
        );
    }

    let stopped = false;
    let lost = false;
    let lastError = null;
    let writeInFlight = null;
    let releasePromise = null;

    const markLost = (err) => {
        lost = true;
        lastError = err || new Error(`${label} ownership lost`);
        stopped = true;
        clearInterval(timer);
    };

    const timer = setInterval(() => {
        if (stopped || lost || writeInFlight) return;
        if (!client?.isReady) {
            markLost(new Error(`${label} lost: Redis disconnected`));
            return;
        }
        const p = writeExpiry()
            .catch((err) => {
                console.error(`${label} heartbeat error:`, err.message);
                markLost(err);
            })
            .finally(() => {
                if (writeInFlight === p) {
                    writeInFlight = null;
                }
            });
        writeInFlight = p;
    }, heartbeatMs);

    if (typeof timer.unref === "function") {
        timer.unref();
    }

    const triggerHeartbeat = () => {
        if (stopped || lost || writeInFlight) return null;
        if (!client?.isReady) {
            markLost(new Error(`${label} lost: Redis disconnected`));
            return null;
        }
        const p = writeExpiry()
            .catch((err) => {
                console.error(`${label} heartbeat error:`, err.message);
                markLost(err);
            })
            .finally(() => {
                if (writeInFlight === p) {
                    writeInFlight = null;
                }
            });
        writeInFlight = p;
        return p;
    };

    const assertHeld = () => {
        if (lost) {
            throw createHttpError(
                409,
                `${label} ownership was lost: ${lastError?.message || "heartbeat failed"}`
            );
        }
    };

    // Serialized release: stops future heartbeats, awaits any in-flight write,
    // and only then removes the token via HDEL so it can never be resurrected.
    const release = async () => {
        if (releasePromise) {
            return releasePromise;
        }
        stopped = true;
        clearInterval(timer);

        releasePromise = (async () => {
            if (writeInFlight) {
                await writeInFlight.catch(() => {});
            }
            if (!client?.isReady) return;
            try {
                await client.hDel(key, token);
            } catch (err) {
                console.error(`${label} release error:`, err.message);
            }
        })();

        return releasePromise;
    };

    return {
        key,
        token,
        get lost() {
            return lost;
        },
        get lastError() {
            return lastError;
        },
        assertHeld,
        triggerHeartbeat,
        release
    };
};

const hasActiveHashLease = async ({ key, client = redisClient }) => {
    if (!client?.isReady) {
        throw createHttpError(
            503,
            "Coordination service temporarily unavailable. Please try again shortly."
        );
    }

    const entries = await client.hGetAll(key);
    const now = Date.now();
    const expiredTokens = [];
    let hasActive = false;

    for (const [token, expiresAtRaw] of Object.entries(entries || {})) {
        const expiresAt = Number(expiresAtRaw);
        if (!Number.isFinite(expiresAt) || expiresAt <= now) {
            expiredTokens.push(token);
        } else {
            hasActive = true;
        }
    }

    if (expiredTokens.length > 0) {
        try {
            await client.hDel(key, expiredTokens);
        } catch (err) {
            console.error("Failed pruning expired lease tokens:", err.message);
        }
    }

    return hasActive;
};

/**
 * Registers an active AI request/stream for a workspace (fail-closed, atomic,
 * race-safe heartbeat/release). Covers both new chats (no chatId) and existing chats.
 */
export const acquireWorkspaceStreamToken = async ({
    workspaceId,
    ttlMs = DEFAULT_LEASE_TTL_MS,
    heartbeatMs = DEFAULT_HEARTBEAT_MS,
    client = redisClient
}) => {
    if (!workspaceId) {
        throw createHttpError(400, "Workspace ID is required");
    }

    return acquireHashLease({
        key: getWorkspaceStreamHashKey(workspaceId),
        ttlMs,
        heartbeatMs,
        client,
        label: "workspace stream token"
    });
};

export const hasActiveWorkspaceStreams = async ({
    workspaceId,
    client = redisClient
}) =>
    hasActiveHashLease({
        key: getWorkspaceStreamHashKey(workspaceId),
        client
    });

/**
 * Registers an active document-indexing worker lease for a workspace so
 * workspace deletion cannot complete while any worker can still write vectors.
 */
export const acquireWorkspaceIndexingToken = async ({
    workspaceId,
    ttlMs = DEFAULT_LEASE_TTL_MS,
    heartbeatMs = DEFAULT_HEARTBEAT_MS,
    client = redisClient
}) => {
    if (!workspaceId) {
        throw createHttpError(400, "Workspace ID is required");
    }

    return acquireHashLease({
        key: getWorkspaceIndexingHashKey(workspaceId),
        ttlMs,
        heartbeatMs,
        client,
        label: "workspace indexing lease"
    });
};

export const hasActiveWorkspaceIndexing = async ({
    workspaceId,
    client = redisClient
}) =>
    hasActiveHashLease({
        key: getWorkspaceIndexingHashKey(workspaceId),
        client
    });
