import "dotenv/config";
import mongoose from "mongoose";

import app from "./src/app.js";
import connectDB from "./src/config/db.js";
import redisClient, { connectRedis } from "./src/config/redis.js";

const PORT = Number(process.env.PORT) || 3000;
const SHUTDOWN_TIMEOUT_MS = 10_000;

let httpServer = null;
let isShuttingDown = false;

const shutdown = async (signal) => {
    if (isShuttingDown) {
        return;
    }
    isShuttingDown = true;
    console.log(`${signal} received. Shutting down API server...`);

    const forceTimer = setTimeout(() => {
        console.error("Graceful shutdown timed out. Forcing exit.");
        process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    if (typeof forceTimer.unref === "function") {
        forceTimer.unref();
    }

    let exitCode = 0;

    try {
        if (httpServer) {
            await new Promise((resolve, reject) => {
                httpServer.close((err) => {
                    if (err) return reject(err);
                    resolve();
                });
            });
        }
    } catch (error) {
        exitCode = 1;
        console.error("HTTP server close error:", error.message);
    }

    try {
        if (redisClient.isOpen) {
            await redisClient.quit();
        }
    } catch (error) {
        exitCode = 1;
        console.error("Redis disconnect error:", error.message);
    }

    try {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }
    } catch (error) {
        exitCode = 1;
        console.error("MongoDB disconnect error:", error.message);
    }

    clearTimeout(forceTimer);
    process.exit(exitCode);
};

const startServer = async () => {
    await connectDB();
    await connectRedis();

    httpServer = app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

startServer();
