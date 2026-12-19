import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import app from "./src/app.js";
import connectDB from "./src/config/db.js";
import redisClient, { connectRedis } from "./src/config/redis.js";
import { createWorkerSupervisor } from "./src/services/workerSupervisor.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const API_SHUTDOWN_TIMEOUT_MS = 15_000;
const WORKER_STARTUP_TIMEOUT_MS = 30_000;
const WORKER_SHUTDOWN_TIMEOUT_MS = 8_000;

let httpServer = null;
let workerSupervisor = null;
let isShuttingDown = false;

const shutdown = async (signal, requestedExitCode = 0) => {
    if (isShuttingDown) {
        return;
    }
    isShuttingDown = true;
    console.log(`${signal} received. Shutting down API and worker...`);

    const forceTimer = setTimeout(() => {
        console.error("Graceful shutdown timed out. Forcing exit.");
        process.exit(1);
    }, API_SHUTDOWN_TIMEOUT_MS);

    if (typeof forceTimer.unref === "function") {
        forceTimer.unref();
    }

    let exitCode = requestedExitCode;

    // 1. Stop accepting new HTTP requests
    try {
        if (httpServer) {
            await new Promise((resolve, reject) => {
                httpServer.close((err) => {
                    if (err) return reject(err);
                    resolve();
                });
            });
            console.log("HTTP server closed.");
        }
    } catch (error) {
        exitCode = 1;
        console.error("HTTP server close error:", error.message);
    }

    // 2. Gracefully stop the worker child process (confirmed exit required)
    let workerStopConfirmed = true;
    try {
        if (workerSupervisor) {
            await workerSupervisor.stop();
        }
    } catch (error) {
        workerStopConfirmed = false;
        exitCode = 1;
        console.error("Worker shutdown error:", error.message);
    }

    if (!workerStopConfirmed) {
        console.error(
            "Skipping API Redis/MongoDB disconnect because worker termination was not confirmed. Exiting with non-zero status; residual worker process cleanup requires manual or platform-level verification."
        );
        clearTimeout(forceTimer);
        process.exit(exitCode);
        return;
    }

    // 3. Close API Redis connection
    try {
        if (redisClient.isOpen) {
            await redisClient.quit();
            console.log("API Redis disconnected.");
        }
    } catch (error) {
        exitCode = 1;
        console.error("Redis disconnect error:", error.message);
    }

    // 4. Close API MongoDB connection
    try {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
            console.log("API MongoDB disconnected.");
        }
    } catch (error) {
        exitCode = 1;
        console.error("MongoDB disconnect error:", error.message);
    }

    clearTimeout(forceTimer);
    process.exit(exitCode);
};

const startServer = async () => {
    try {
        await connectDB();
        await connectRedis();

        if (!redisClient.isReady) {
            throw new Error("API Redis client is not ready");
        }

        // Start HTTP server on Render's assigned PORT
        await new Promise((resolve, reject) => {
            const server = app.listen(PORT, () => {
                httpServer = server;
                console.log(`Server running on port ${PORT}`);
                resolve();
            });
            server.once("error", reject);
        });

        // Start background worker directly via Node.js with IPC readiness handshake
        workerSupervisor = createWorkerSupervisor({
            cwd: __dirname,
            env: process.env,
            startupTimeoutMs: WORKER_STARTUP_TIMEOUT_MS,
            shutdownTimeoutMs: WORKER_SHUTDOWN_TIMEOUT_MS,
            onReady: ({ pid, bootMs }) => {
                console.log(
                    `Background worker is ready (pid: ${pid ?? "unknown"}, boot: ${bootMs}ms).`
                );
            },
            onFatal: (error) => {
                console.error(
                    "Worker failed permanently; shutting down service so deployment fails loudly:",
                    error.message
                );
                shutdown("WORKER_FATAL", 1);
            }
        });

        const spawnedWorker = workerSupervisor.start();
        if (!spawnedWorker) {
            throw new Error("Failed to start background worker process");
        }
    } catch (error) {
        console.error("Startup failed:", error.message);
        await shutdown("STARTUP_FAILED", 1);
    }
};

process.on("SIGINT", () => shutdown("SIGINT", 0));
process.on("SIGTERM", () => shutdown("SIGTERM", 0));

startServer();
