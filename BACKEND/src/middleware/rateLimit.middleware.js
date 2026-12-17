import redisClient from "../config/redis.js";

const memoryStore = new Map();

const incrementInMemory = (key, windowSeconds) => {
    const now = Date.now();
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
                count = await redisClient.incr(key);

                if (count === 1) {
                    await redisClient.expire(key, windowSeconds);
                }
            } else {
                count = incrementInMemory(key, windowSeconds);
            }

            if (count > maxRequests) {
                res.set("Retry-After", String(windowSeconds));
                return res.status(429).json({ message });
            }

            return next();
        } catch (error) {
            console.error("Rate limiter error:", error.message);
            return next();
        }
    };
};
