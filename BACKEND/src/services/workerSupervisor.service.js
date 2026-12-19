import { spawn } from "node:child_process";

const DEFAULT_MAX_RESTARTS = 3;
const DEFAULT_BASE_RESTART_DELAY_MS = 2_000;
const DEFAULT_MAX_RESTART_DELAY_MS = 30_000;
const DEFAULT_STARTUP_TIMEOUT_MS = 30_000;
const DEFAULT_STABLE_RUN_RESET_MS = 60_000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 8_000;
const DEFAULT_SIGKILL_GRACE_MS = 2_000;

export const WORKER_SCRIPT_RELATIVE_PATH = "src/workers/startDocumentWorker.js";
export const WORKER_READY_MESSAGE_TYPE = "worker:ready";
export const WORKER_ERROR_MESSAGE_TYPE = "worker:error";

/**
 * Resolves the direct Node.js command and arguments to run the worker script
 * without an intermediate npm wrapper process.
 *
 * Benefits:
 * - Saves ~35–45 MB RSS on memory-constrained instances (Render Free 512 MB)
 * - Gives the supervisor the exact worker PID for reliable SIGTERM/SIGKILL
 * - Enables built-in Node.js IPC while keeping stdout/stderr inherited
 */
export const resolveWorkerSpawnSpec = () => ({
    command: process.execPath,
    args: [WORKER_SCRIPT_RELATIVE_PATH],
    options: {
        stdio: ["inherit", "inherit", "inherit", "ipc"]
    }
});

const isChildExited = (child) =>
    child.exitCode !== null || child.signalCode !== null;

/**
 * Manages a single background worker child process alongside the Express API.
 * - Zero external dependencies (uses Node.js built-in child_process.spawn + IPC)
 * - Stays in "starting" until the current worker sends an IPC ready signal
 * - Enforces a configurable startup timeout to catch hung initialization
 * - Guarantees at most one active worker process and one pending restart timer
 * - Applies bounded exponential backoff on unexpected exits (prevents crash loops)
 * - Resolves shutdown only after confirmed child exit; rejects if unconfirmed
 */
export const createWorkerSupervisor = ({
    cwd = process.cwd(),
    env = process.env,
    spawnFn = spawn,
    maxRestarts = DEFAULT_MAX_RESTARTS,
    baseRestartDelayMs = DEFAULT_BASE_RESTART_DELAY_MS,
    maxRestartDelayMs = DEFAULT_MAX_RESTART_DELAY_MS,
    startupTimeoutMs = DEFAULT_STARTUP_TIMEOUT_MS,
    stableRunResetMs = DEFAULT_STABLE_RUN_RESET_MS,
    shutdownTimeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    sigkillGraceMs = DEFAULT_SIGKILL_GRACE_MS,
    logger = console,
    onFatal = null,
    onReady = null
} = {}) => {
    let child = null;
    let state = "idle"; // idle | starting | running | restarting | stopping | stopped | failed
    let isStopping = false;
    let stopPromise = null;
    let terminationUnconfirmed = false;
    let lastTerminationError = null;
    let restartCount = 0;
    let restartTimer = null;
    let startupTimer = null;
    let stableTimer = null;
    let startedAt = null;
    let readyAt = null;
    let fatalCalled = false;
    const spawnErrorObserved = new WeakSet();
    const failedSpawnClosed = new WeakSet();
    const activeTerminations = new WeakMap();

    const confirmFailedSpawnClose = (target) => {
        if (
            target &&
            target.pid === undefined &&
            spawnErrorObserved.has(target)
        ) {
            failedSpawnClosed.add(target);
        }
    };

    const isConfirmedTerminated = (target) =>
        isChildExited(target) ||
        (target.pid === undefined && failedSpawnClosed.has(target));

    const clearTimer = (timer) => {
        if (timer) {
            clearTimeout(timer);
        }
        return null;
    };

    const clearTimers = () => {
        restartTimer = clearTimer(restartTimer);
        startupTimer = clearTimer(startupTimer);
        stableTimer = clearTimer(stableTimer);
    };

    const triggerFatal = (reason) => {
        if (fatalCalled || isStopping) return;
        fatalCalled = true;
        state = "failed";
        clearTimers();
        logger.error(`[worker-supervisor] Fatal: ${reason}`);
        if (typeof onFatal === "function") {
            onFatal(new Error(reason));
        }
    };

    const scheduleRestart = (reason) => {
        if (isStopping || terminationUnconfirmed || restartTimer || child) {
            return;
        }

        if (restartCount >= maxRestarts) {
            triggerFatal(
                `Worker exceeded max restarts (${maxRestarts}). Last cause: ${reason}`
            );
            return;
        }

        restartCount += 1;
        const delayMs = Math.min(
            maxRestartDelayMs,
            baseRestartDelayMs * 2 ** (restartCount - 1)
        );
        state = "restarting";
        logger.warn(
            `[worker-supervisor] Worker exited unexpectedly (${reason}). Restart ${restartCount}/${maxRestarts} in ${delayMs}ms.`
        );

        restartTimer = setTimeout(() => {
            restartTimer = null;
            if (!isStopping && !terminationUnconfirmed) {
                start();
            }
        }, delayMs);

        if (typeof restartTimer.unref === "function") {
            restartTimer.unref();
        }
    };

    /**
     * Terminates the target child process and resolves ONLY after exit is confirmed.
     * Rejects with a descriptive Error if SIGTERM/SIGKILL fail or no exit event arrives.
     */
    const terminateProcess = (target) => {
        if (!target || isConfirmedTerminated(target)) {
            return Promise.resolve();
        }

        const inProgress = activeTerminations.get(target);
        if (inProgress) {
            return inProgress;
        }

        const terminationPromise = new Promise((resolve, reject) => {
            const pidLabel = target.pid ?? "unknown";
            let settled = false;
            let sigkillAttempted = false;
            let killTimer = null;
            let sigkillWaitTimer = null;

            const cleanup = () => {
                killTimer = clearTimer(killTimer);
                sigkillWaitTimer = clearTimer(sigkillWaitTimer);
                if (typeof target.removeListener === "function") {
                    target.removeListener("exit", onExit);
                    target.removeListener("close", onClose);
                }
            };

            const confirmExit = () => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve();
            };

            const failUnconfirmed = (reason) => {
                if (settled) return;
                if (isConfirmedTerminated(target)) {
                    confirmExit();
                    return;
                }
                settled = true;
                cleanup();
                const error = new Error(
                    `Failed to confirm termination of worker process (pid: ${pidLabel}): ${reason}`
                );
                // Mark unconfirmed synchronously before rejecting to close any post-settlement race
                if (target === child) {
                    terminationUnconfirmed = true;
                    lastTerminationError = error;
                }
                logger.error(`[worker-supervisor] ${error.message}`);
                reject(error);
            };

            const onExit = () => confirmExit();
            const onClose = () => {
                // Only confirm a failed async spawn after close arrives with no created PID
                confirmFailedSpawnClose(target);
                if (isConfirmedTerminated(target)) {
                    confirmExit();
                }
            };

            const escalateToSigkill = (triggerReason) => {
                if (settled || sigkillAttempted) return;
                if (isConfirmedTerminated(target)) {
                    confirmExit();
                    return;
                }

                sigkillAttempted = true;
                killTimer = clearTimer(killTimer);
                logger.error(
                    `[worker-supervisor] Worker (pid: ${pidLabel}) ${triggerReason}; sending SIGKILL.`
                );

                try {
                    const sent = target.kill("SIGKILL");
                    if (sent === false) {
                        failUnconfirmed(
                            "SIGKILL returned false and exit was not confirmed."
                        );
                        return;
                    }
                } catch (error) {
                    failUnconfirmed(
                        `SIGKILL threw "${error?.message || error}" and exit was not confirmed.`
                    );
                    return;
                }

                // Resolve only once the child emits its exit event within grace period
                sigkillWaitTimer = setTimeout(() => {
                    sigkillWaitTimer = null;
                    failUnconfirmed(
                        `no exit event received within ${sigkillGraceMs}ms after SIGKILL.`
                    );
                }, sigkillGraceMs);
            };

            target.once("exit", onExit);
            target.once("close", onClose);

            // Recheck after registering listeners so no signal is sent to an already-exited child
            if (isConfirmedTerminated(target)) {
                confirmExit();
                return;
            }

            killTimer = setTimeout(() => {
                killTimer = null;
                escalateToSigkill(
                    `did not exit within ${shutdownTimeoutMs}ms after SIGTERM`
                );
            }, shutdownTimeoutMs);

            try {
                const sent = target.kill("SIGTERM");
                if (sent === false) {
                    escalateToSigkill("SIGTERM returned false");
                }
            } catch (error) {
                escalateToSigkill(
                    `SIGTERM threw "${error?.message || error}"`
                );
            }
        });

        activeTerminations.set(target, terminationPromise);
        const clearActive = () => {
            if (activeTerminations.get(target) === terminationPromise) {
                activeTerminations.delete(target);
            }
        };
        terminationPromise.then(clearActive, clearActive);

        return terminationPromise;
    };

    const start = () => {
        if (isStopping || terminationUnconfirmed) {
            return null;
        }

        // Prevent duplicate worker processes during startup or while one is active
        if (child || state === "starting" || state === "running") {
            return child;
        }

        restartTimer = clearTimer(restartTimer);

        state = "starting";
        readyAt = null;
        const spec = resolveWorkerSpawnSpec();

        let spawned;
        try {
            spawned = spawnFn(spec.command, spec.args, {
                cwd,
                env: { ...env },
                ...spec.options
            });
        } catch (error) {
            state = "failed";
            triggerFatal(`Failed to spawn worker process: ${error.message}`);
            return null;
        }

        if (!spawned) {
            state = "failed";
            triggerFatal("Worker spawn returned no child process.");
            return null;
        }

        child = spawned;
        startedAt = Date.now();
        let isReady = false;
        let startupTimedOut = false;
        let lastInitError = null;
        let lastProcessError = null;
        let handledExit = false;

        logger.log(
            `[worker-supervisor] Spawned worker process (pid: ${spawned.pid ?? "unknown"}); waiting for readiness signal (timeout: ${startupTimeoutMs}ms).`
        );

        const onChildDown = (reason) => {
            if (handledExit) return;
            handledExit = true;

            if (child === spawned) {
                startupTimer = clearTimer(startupTimer);
                stableTimer = clearTimer(stableTimer);
                child = null;
            }

            if (isStopping || terminationUnconfirmed) {
                return;
            }

            const parts = [reason];
            if (!isReady && lastInitError) {
                parts.push(`init error: ${lastInitError}`);
            }
            if (lastProcessError) {
                parts.push(`process error: ${lastProcessError}`);
            }
            scheduleRestart(parts.join("; "));
        };

        startupTimer = setTimeout(() => {
            startupTimer = null;
            if (
                child !== spawned ||
                isStopping ||
                handledExit ||
                isReady
            ) {
                return;
            }

            const reason = `startup timeout after ${startupTimeoutMs}ms without readiness signal`;
            startupTimedOut = true;
            lastInitError = reason;
            logger.error(
                `[worker-supervisor] Worker (pid: ${spawned.pid ?? "unknown"}) failed to become ready: ${reason}. Terminating before restart.`
            );

            // Terminate the hung child and ONLY allow restart after exit is confirmed
            terminateProcess(spawned)
                .then(() => {
                    onChildDown(reason);
                })
                .catch((termError) => {
                    // Do NOT clear child or schedule a replacement while old worker may still be alive
                    terminationUnconfirmed = true;
                    lastTerminationError = termError;
                    handledExit = true;
                    stableTimer = clearTimer(stableTimer);
                    triggerFatal(
                        `Cannot restart worker after startup timeout: ${termError.message}`
                    );
                });
        }, startupTimeoutMs);

        if (typeof startupTimer.unref === "function") {
            startupTimer.unref();
        }

        spawned.on("message", (message) => {
            // Ignore IPC messages from stale/replaced child processes or after shutdown begins
            if (child !== spawned || isStopping || handledExit) {
                return;
            }

            if (!message || typeof message !== "object") {
                return;
            }

            if (message.type === WORKER_ERROR_MESSAGE_TYPE) {
                if (typeof message.message === "string" && message.message) {
                    lastInitError = message.message;
                }
                logger.error(
                    `[worker-supervisor] Worker initialization error reported (pid: ${spawned.pid ?? "unknown"}): ${lastInitError ?? "unknown error"}`
                );
                return;
            }

            if (message.type === WORKER_READY_MESSAGE_TYPE && !isReady) {
                // Ignore late readiness if startup already timed out
                if (startupTimedOut) {
                    return;
                }

                isReady = true;
                startupTimer = clearTimer(startupTimer);
                state = "running";
                readyAt = Date.now();
                const bootMs = startedAt ? readyAt - startedAt : 0;

                logger.log(
                    `[worker-supervisor] Worker ready (pid: ${spawned.pid ?? "unknown"}) after ${bootMs}ms.`
                );

                // Reset restart counter only after worker stays ready past threshold
                stableTimer = setTimeout(() => {
                    stableTimer = null;
                    if (
                        child === spawned &&
                        !isStopping &&
                        !terminationUnconfirmed &&
                        state === "running" &&
                        restartCount > 0
                    ) {
                        logger.log(
                            `[worker-supervisor] Worker stable for ${stableRunResetMs}ms; resetting restart counter.`
                        );
                        restartCount = 0;
                    }
                }, stableRunResetMs);

                if (typeof stableTimer.unref === "function") {
                    stableTimer.unref();
                }

                if (typeof onReady === "function") {
                    onReady({ pid: spawned.pid ?? null, bootMs });
                }
            }
        });

        spawned.on("error", (error) => {
            lastProcessError = error?.message || String(error);
            if (spawned.pid === undefined) {
                // Record spawn error only; lifecycle is NOT confirmed finished until close arrives
                spawnErrorObserved.add(spawned);
            }
            logger.error(
                `[worker-supervisor] Worker process error (pid: ${spawned.pid ?? "unknown"}): ${lastProcessError}`
            );
            // Never treat "error" alone as proof that the process has exited
        });

        spawned.on("exit", (code, signal) => {
            const ranForMs = startedAt ? Date.now() - startedAt : 0;
            const phase = isReady ? "after ready" : "before ready";
            const detail = signal
                ? `signal ${signal} ${phase} (${ranForMs}ms)`
                : `code ${code} ${phase} (${ranForMs}ms)`;
            onChildDown(detail);
        });

        spawned.on("close", (code, signal) => {
            if (handledExit) {
                return;
            }
            confirmFailedSpawnClose(spawned);
            if (!isConfirmedTerminated(spawned)) {
                logger.warn(
                    `[worker-supervisor] Worker close event received without confirmed exit (pid: ${spawned.pid ?? "unknown"}); keeping child reference.`
                );
                return;
            }
            const ranForMs = startedAt ? Date.now() - startedAt : 0;
            const phase = isReady ? "after ready" : "before ready";
            const prefix =
                spawned.pid === undefined && failedSpawnClosed.has(spawned)
                    ? "spawn failed and closed"
                    : "closed";
            const detail = signal
                ? `${prefix} (signal ${signal}) ${phase} (${ranForMs}ms)`
                : `${prefix} (code ${code}) ${phase} (${ranForMs}ms)`;
            onChildDown(detail);
        });

        return spawned;
    };

    const stop = () => {
        if (stopPromise) {
            return stopPromise;
        }

        isStopping = true;
        state = "stopping";
        clearTimers();

        if (terminationUnconfirmed) {
            const error =
                lastTerminationError ||
                new Error("Worker termination could not be confirmed.");
            state = "failed";
            logger.error(
                `[worker-supervisor] Worker shutdown failed: ${error.message}`
            );
            stopPromise = Promise.reject(error);
            return stopPromise;
        }

        const current = child;
        if (!current) {
            state = "stopped";
            stopPromise = Promise.resolve();
            return stopPromise;
        }

        logger.log(
            `[worker-supervisor] Sending SIGTERM to worker process (pid: ${current.pid ?? "unknown"})...`
        );

        stopPromise = terminateProcess(current).then(
            () => {
                if (child === current) {
                    child = null;
                }
                terminationUnconfirmed = false;
                state = "stopped";
                logger.log("[worker-supervisor] Worker process stopped.");
            },
            (error) => {
                terminationUnconfirmed = true;
                lastTerminationError = error;
                state = "failed";
                logger.error(
                    `[worker-supervisor] Worker shutdown failed: ${error.message}`
                );
                throw error;
            }
        );

        return stopPromise;
    };

    const getStatus = () => ({
        state,
        pid: child?.pid ?? null,
        restartCount,
        isRunning: Boolean(child) && state === "running",
        isReady: Boolean(child) && state === "running" && readyAt !== null,
        terminationUnconfirmed
    });

    return {
        start,
        stop,
        getStatus
    };
};
