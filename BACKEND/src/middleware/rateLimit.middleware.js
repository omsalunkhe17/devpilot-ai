import redisClient from "../config/redis.js";

const memoryStore = new Map();
const MAX_MEMORY_ENTRIES = 5000;

const RATE_LIMIT_LUA = `
local current = redis.call("incr", KEYS[1])
if current == 1 then
    redis.call("expire", KEYS[1], tonumber(ARGV[1]))
end
return current
`;

const pruneExpiredMemoryEntries = (now) => {
    for (const [key, entry] of memoryStore.entries()) {
        if (!entry || entry.expiresAt <= now) {
            memoryStore.delete(key);
        }
    }
};

const incrementInMemory = (key, windowSeconds) => {
    const now = Date.now();
    if (memoryStore.size >= MAX_MEMORY_ENTRIES) {
        pruneExpiredMemoryEntries(now);
    }

    const existing = memoryStore.get(key);

    if (!existing || existing.expiresAt <= now) {
        memoryStore.set(key, {
            count: 1,
            expiresAt: now + windowSeconds * 1000
        });
        return 1;
    }

    existing.count += 1;
    return existing.count;
};

export const createRateLimiter = ({
    keyPrefix,
    windowSeconds,
    maxRequests,
    keyGenerator,
    message = "Too many requests. Please try again later."
}) => {
    return async (req, res, next) => {
        try {
            const identifier = keyGenerator ? keyGenerator(req) : req.ip;

            if (!identifier) {
                return next();
            }

            const key = `ratelimit:${keyPrefix}:${identifier}`;
            let count;

            if (redisClient.isReady) {
                if (typeof redisClient.eval === "function") {
                    count = Number(
                        await redisClient.eval(RATE_LIMIT_LUA, {
                            keys: [key],
                            arguments: [String(windowSeconds)]
                        })
                    );
                } else {
                    count = await redisClient.incr(key);
                    if (count === 1) {
                        await redisClient.expire(key, windowSeconds);
                    }
                }
            } else {
                // Safe per-process fallback when Redis is temporarily disconnected
                count = incrementInMemory(key, windowSeconds);
            }

            if (count > maxRequests) {
                res.set("Retry-After", String(windowSeconds));
                return res.status(429).json({ message });
            }

            return next();
        } catch (error) {
            console.error("Rate limiter error:", error.message);
            // Fall back to in-memory limiting on transient Redis errors
            try {
                const identifier = keyGenerator ? keyGenerator(req) : req.ip;
                if (identifier) {
                    const fallbackCount = incrementInMemory(
                        `ratelimit:${keyPrefix}:${identifier}`,
                        windowSeconds
                    );
                    if (fallbackCount > maxRequests) {
                        res.set("Retry-After", String(windowSeconds));
                        return res.status(429).json({ message });
                    }
                }
            } catch {
                // Continue gracefully if fallback also fails
            }
            return next();
        }
    };
};

export const getUserRateLimitKey = (req) =>
    req.user?.userId ? String(req.user.userId) : req.ip;
