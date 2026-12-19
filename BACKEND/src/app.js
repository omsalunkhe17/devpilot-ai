import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";

import redisClient from "./config/redis.js";
import {
    globalErrorHandler,
    securityHeaders
} from "./middleware/security.middleware.js";
import testRouter from "./routes/test.routes.js";
import authRouter from "./routes/auth.routes.js";
import workspaceRouter from "./routes/workspace.routes.js";
import documentRouter from "./routes/document.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import usageRoutes from "./routes/usage.routes.js";

const app = express();

app.disable("x-powered-by");

// Configure trust proxy explicitly based on deployment topology
// (avoid blindly trusting arbitrary proxy chains).
if (typeof process.env.TRUST_PROXY === "string" && process.env.TRUST_PROXY.trim()) {
    const raw = process.env.TRUST_PROXY.trim();
    if (/^\d+$/.test(raw)) {
        app.set("trust proxy", Number(raw));
    } else if (raw === "true") {
        app.set("trust proxy", 1);
    } else if (raw === "false") {
        app.set("trust proxy", false);
    } else {
        app.set("trust proxy", raw);
    }
} else if (process.env.NODE_ENV === "production") {
    app.set("trust proxy", 1);
}

export const normalizeFrontendUrl = (value) =>
    (typeof value === "string" ? value.trim() : "").replace(/\/+$/, "") ||
    "http://localhost:5173";

app.use(securityHeaders);
app.use(
    cors({
        origin: normalizeFrontendUrl(process.env.FRONTEND_URL),
        credentials: true
    })
);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

// Basic liveness probe (no secrets, config, or internal host details)
app.get("/health", (req, res) => {
    return res.status(200).json({
        status: "ok",
        uptimeSeconds: Math.floor(process.uptime())
    });
});

// Dependency readiness probe (minimal booleans only)
app.get("/health/ready", (req, res) => {
    const mongoReady = mongoose.connection.readyState === 1;
    const redisReady = Boolean(redisClient.isReady);
    const isReady = mongoReady && redisReady;

    return res.status(isReady ? 200 : 503).json({
        status: isReady ? "ready" : "degraded",
        dependencies: {
            mongo: mongoReady,
            redis: redisReady
        }
    });
});

app.use("/api/test", testRouter);
app.use("/api/auth", authRouter);
app.use("/api/workspaces", workspaceRouter);
app.use("/api/documents", documentRouter);
app.use("/api/ai", aiRoutes);
app.use("/api/usage", usageRoutes);

app.use(globalErrorHandler);

export default app;
