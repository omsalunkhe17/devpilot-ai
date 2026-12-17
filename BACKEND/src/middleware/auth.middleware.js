
import jwt from "jsonwebtoken";
import redisClient from "../config/redis.js";
import userModel from "../models/user.model.js";

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

export const authUser = async (req, res, next) => {
    try {
        const token = req.cookies?.token;

        if (!token) {
            return res.status(401).json({
                message: "Authentication required"
            });
        }

        const decoded = jwt.verify(
            token,
            process.env.JWT_TOKEN
        );

        if (!decoded.jti) {
            return res.status(401).json({
                message: "Please log in again"
            });
        }

        const [isBlacklisted, cachedTokenVersion] = await Promise.all([
            redisClient.get(`blacklist:${decoded.jti}`),
            redisClient.get(`user_token_version:${decoded.userId}`)
        ]);

        if (isBlacklisted) {
            return res.status(401).json({
                message: "Token revoked. Please log in again."
            });
        }

        let currentTokenVersion =
            cachedTokenVersion !== null ? Number(cachedTokenVersion) : null;

        if (currentTokenVersion === null || Number.isNaN(currentTokenVersion)) {
            const user = await userModel
                .findById(decoded.userId)
                .select("tokenVersion")
                .lean();

            if (!user) {
                return res.status(401).json({
                    message: "Invalid or expired token"
                });
            }

            currentTokenVersion = user.tokenVersion ?? 0;

            await redisClient.set(
                `user_token_version:${decoded.userId}`,
                String(currentTokenVersion),
                { EX: SESSION_TTL_SECONDS }
            );
        }

        if ((decoded.tokenVersion ?? 0) !== currentTokenVersion) {
            return res.status(401).json({
                message: "Session expired. Please log in again."
            });
        }

        req.user = decoded;
        next();
    } catch (error) {
        if (error.name === "JsonWebTokenError" ||
            error.name === "TokenExpiredError") {
            return res.status(401).json({
                message: "Invalid or expired token"
            });
        }

        // Redis or another unexpected failure:
        // do not allow the protected request through.
        return res.status(503).json({
            message: "Authentication service temporarily unavailable"
        });
    }
};
