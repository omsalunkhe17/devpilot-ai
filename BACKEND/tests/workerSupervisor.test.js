import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";

import {
    WORKER_ERROR_MESSAGE_TYPE,
    WORKER_READY_MESSAGE_TYPE,
    WORKER_SCRIPT_RELATIVE_PATH,
    createWorkerSupervisor,
    resolveWorkerSpawnSpec
} from "../src/services/workerSupervisor.service.js";
import {
    initializeWorker,
    waitForBullWorkersReady
} from "../src/workers/startDocumentWorker.js";

class FakeChildProcess extends EventEmitter {
    constructor(pid) {
        super();
        this.pid = pid;
        this.exitCode = null;
        this.signalCode = null;
        this.signalsReceived = [];
        this.autoExitOnSigterm = true;
        this.sigtermExitDelayMs = 0;
        this.sigkillExitDelayMs = 0;
    }

    kill(signal) {
        this.signalsReceived.push(signal);
        if (signal === "SIGTERM" && this.autoExitOnSigterm) {
            setTimeout(() => {
                this.exitCode = 0;
                this.signalCode = "SIGTERM";
                this.emit("exit", 0, "SIGTERM");
            }, this.sigtermExitDelayMs);
        } else if (signal === "SIGKILL") {
            setTimeout(() => {
                this.exitCode = null;
                this.signalCode = "SIGKILL";
                this.emit("exit", null, "SIGKILL");
            }, this.sigkillExitDelayMs);
        }
        return true;
    }

    sendReady() {
        this.emit("message", { type: WORKER_READY_MESSAGE_TYPE });
    }

    sendError(message) {
        this.emit("message", { type: WORKER_ERROR_MESSAGE_TYPE, message });
    }

    simulateExit(code = 1, signal = null) {
        this.exitCode = code;
        this.signalCode = signal;
        this.emit("exit", code, signal);
    }

    simulateError(error) {
        this.emit("error", error);
    }
}

const createSilentLogger = () => ({
    logs: [],
    warns: [],
    errors: [],
    log(...args) {
        this.logs.push(args.join(" "));
    },
    warn(...args) {
        this.warns.push(args.join(" "));
    },
    error(...args) {
        this.errors.push(args.join(" "));
    }
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe("resolveWorkerSpawnSpec", () => {
    it("launches the worker directly with Node.js and IPC enabled (no npm wrapper)", () => {
        const spec = resolveWorkerSpawnSpec();

        assert.equal(spec.command, process.execPath);
        assert.deepEqual(spec.args, [WORKER_SCRIPT_RELATIVE_PATH]);
        assert.deepEqual(spec.options.stdio, [
            "inherit",
            "inherit",
            "inherit",
            "ipc"
        ]);
    });
});

describe("createWorkerSupervisor", () => {
    it("stays in starting state until ready signal arrives, prevents duplicates, and inherits env", async () => {
        const spawned = [];
        const readyEvents = [];
        const logger = createSilentLogger();
        const env = {
            NODE_ENV: "test",
            CUSTOM_WORKER_FLAG: "enabled"
        };

        const supervisor = createWorkerSupervisor({
            cwd: "/fake/backend",
            env,
            logger,
            onReady: (info) => readyEvents.push(info),
            spawnFn: (command, args, options) => {
                const child = new FakeChildProcess(1000 + spawned.length);
                spawned.push({ command, args, options, child });
                return child;
            }
        });

        const first = supervisor.start();
        const second = supervisor.start();

        assert.equal(spawned.length, 1);
        assert.equal(first, second);
        assert.equal(spawned[0].command, process.execPath);
        assert.deepEqual(spawned[0].args, [WORKER_SCRIPT_RELATIVE_PATH]);
        assert.equal(spawned[0].options.cwd, "/fake/backend");
        assert.equal(spawned[0].options.env.CUSTOM_WORKER_FLAG, "enabled");
        assert.equal(spawned[0].options.env.NODE_ENV, "test");
        assert.notEqual(spawned[0].options.env, env);
        assert.deepEqual(spawned[0].options.stdio, [
            "inherit",
            "inherit",
            "inherit",
            "ipc"
        ]);

        // Spawn succeeded, but worker is NOT ready yet
        assert.deepEqual(supervisor.getStatus(), {
            state: "starting",
            pid: 1000,
            restartCount: 0,
            isRunning: false,
            isReady: false,
            terminationUnconfirmed: false
        });
        assert.equal(readyEvents.length, 0);

        // Worker sends IPC ready signal after initialization
        spawned[0].child.sendReady();
        // Calling start again while running must still not spawn a duplicate
        const third = supervisor.start();
        assert.equal(third, first);
        assert.equal(spawned.length, 1);

        assert.equal(readyEvents.length, 1);
        assert.equal(readyEvents[0].pid, 1000);
        assert.deepEqual(supervisor.getStatus(), {
            state: "running",
            pid: 1000,
            restartCount: 0,
            isRunning: true,
            isReady: true,
            terminationUnconfirmed: false
        });

        await supervisor.stop();
        assert.deepEqual(spawned[0].child.signalsReceived, ["SIGTERM"]);
        assert.equal(supervisor.getStatus().state, "stopped");
        assert.equal(supervisor.getStatus().isRunning, false);
        assert.equal(supervisor.getStatus().isReady, false);
    });

    it("restarts when worker exits before readiness and never reports ready", async () => {
        const spawned = [];
        const readyEvents = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 2,
            baseRestartDelayMs: 25,
            onReady: (info) => readyEvents.push(info),
            spawnFn: () => {
                const child = new FakeChildProcess(1500 + spawned.length);
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        assert.equal(supervisor.getStatus().state, "starting");

        spawned[0].simulateExit(1, null);
        assert.equal(readyEvents.length, 0);
        assert.equal(supervisor.getStatus().state, "restarting");
        assert.equal(supervisor.getStatus().restartCount, 1);
        assert.ok(
            logger.warns.some((line) => line.includes("before ready")),
            "expected warning to indicate exit before ready"
        );

        await delay(60);
        assert.equal(spawned.length, 2);
        assert.equal(supervisor.getStatus().state, "starting");

        spawned[1].sendReady();
        assert.equal(supervisor.getStatus().state, "running");
        assert.equal(readyEvents.length, 1);
        assert.equal(readyEvents[0].pid, 1501);

        await supervisor.stop();
    });

    it("times out hung initialization, terminates child before restart, and ignores late ready signal", async () => {
        const spawned = [];
        const readyEvents = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            startupTimeoutMs: 40,
            baseRestartDelayMs: 25,
            maxRestarts: 2,
            onReady: (info) => readyEvents.push(info),
            spawnFn: () => {
                const child = new FakeChildProcess(1800 + spawned.length);
                child.sigtermExitDelayMs = 30;
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        assert.equal(spawned.length, 1);
        assert.equal(supervisor.getStatus().state, "starting");

        // Wait past startupTimeoutMs while first child is still terminating
        await delay(55);
        assert.deepEqual(spawned[0].signalsReceived, ["SIGTERM"]);
        // Late ready signal from timed-out child must be ignored
        spawned[0].sendReady();
        assert.equal(readyEvents.length, 0);
        // Replacement must not have spawned before first child exited
        assert.equal(spawned.length, 1);

        // Wait for delayed exit + restart backoff
        await delay(80);
        assert.equal(spawned.length, 2);
        assert.equal(supervisor.getStatus().state, "starting");

        spawned[1].sendReady();
        assert.equal(supervisor.getStatus().state, "running");
        assert.equal(readyEvents.length, 1);
        assert.equal(readyEvents[0].pid, 1801);

        await supervisor.stop();
    });

    it("records worker initialization error, restarts with backoff, and calls onFatal after maxRestarts", async () => {
        const spawned = [];
        const restartTimestamps = [];
        const fatalErrors = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 2,
            baseRestartDelayMs: 30,
            maxRestartDelayMs: 120,
            stableRunResetMs: 5000,
            spawnFn: () => {
                restartTimestamps.push(Date.now());
                const child = new FakeChildProcess(2000 + spawned.length);
                spawned.push(child);
                return child;
            },
            onFatal: (error) => {
                fatalErrors.push(error);
            }
        });

        supervisor.start();
        assert.equal(spawned.length, 1);

        spawned[0].sendError("MongoDB connection refused");
        spawned[0].simulateExit(1, null);
        assert.equal(supervisor.getStatus().state, "restarting");
        assert.equal(supervisor.getStatus().restartCount, 1);
        assert.ok(
            logger.warns.some((line) =>
                line.includes("MongoDB connection refused")
            ),
            "expected init error detail in restart warning"
        );

        await delay(70);
        assert.equal(spawned.length, 2);

        spawned[1].sendReady();
        spawned[1].simulateExit(1, null);
        assert.equal(supervisor.getStatus().state, "restarting");
        assert.equal(supervisor.getStatus().restartCount, 2);

        await delay(110);
        assert.equal(spawned.length, 3);

        spawned[2].simulateExit(1, null);
        await delay(40);
        assert.equal(spawned.length, 3);
        assert.equal(supervisor.getStatus().state, "failed");
        assert.equal(fatalErrors.length, 1);
        assert.match(fatalErrors[0].message, /exceeded max restarts \(2\)/i);

        const firstGap = restartTimestamps[1] - restartTimestamps[0];
        const secondGap = restartTimestamps[2] - restartTimestamps[1];
        assert.ok(firstGap >= 20, `expected firstGap >= 20ms, got ${firstGap}`);
        assert.ok(
            secondGap >= 45,
            `expected secondGap >= 45ms, got ${secondGap}`
        );

        await supervisor.stop();
    });

    it("ignores readiness signals emitted by an old/replaced worker process", async () => {
        const spawned = [];
        const readyEvents = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 2,
            baseRestartDelayMs: 20,
            onReady: (info) => readyEvents.push(info),
            spawnFn: () => {
                const child = new FakeChildProcess(2500 + spawned.length);
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        const oldChild = spawned[0];
        oldChild.simulateExit(1, null);

        await delay(50);
        assert.equal(spawned.length, 2);
        const newChild = spawned[1];
        assert.equal(supervisor.getStatus().state, "starting");

        // Stale ready message from oldChild must NOT transition newChild to running
        oldChild.sendReady();
        assert.equal(supervisor.getStatus().state, "starting");
        assert.equal(supervisor.getStatus().isReady, false);
        assert.equal(readyEvents.length, 0);

        // Ready message from newChild DOES transition to running
        newChild.sendReady();
        assert.equal(supervisor.getStatus().state, "running");
        assert.equal(supervisor.getStatus().isReady, true);
        assert.equal(readyEvents.length, 1);
        assert.equal(readyEvents[0].pid, newChild.pid);

        await supervisor.stop();
    });

    it("resets restartCount only after staying ready for stableRunResetMs", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 2,
            baseRestartDelayMs: 20,
            stableRunResetMs: 50,
            spawnFn: () => {
                const child = new FakeChildProcess(3000 + spawned.length);
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        spawned[0].simulateExit(1, null);
        assert.equal(supervisor.getStatus().restartCount, 1);

        await delay(45);
        assert.equal(spawned.length, 2);

        // Still in starting state — waiting longer without ready must NOT reset counter
        await delay(75);
        assert.equal(supervisor.getStatus().state, "starting");
        assert.equal(supervisor.getStatus().restartCount, 1);

        // Once ready and stable past threshold, counter resets to 0
        spawned[1].sendReady();
        await delay(80);
        assert.equal(supervisor.getStatus().restartCount, 0);

        await supervisor.stop();
    });

    it("handles synchronous spawn failure and calls onFatal", () => {
        const fatalErrors = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            spawnFn: () => {
                throw new Error("ENOENT node");
            },
            onFatal: (error) => {
                fatalErrors.push(error);
            }
        });

        const result = supervisor.start();
        assert.equal(result, null);
        assert.equal(supervisor.getStatus().state, "failed");
        assert.equal(fatalErrors.length, 1);
        assert.match(fatalErrors[0].message, /ENOENT node/);
    });

    it("handles error followed by exit and close without scheduling duplicate restarts", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 2,
            baseRestartDelayMs: 40,
            spawnFn: () => {
                const child = new FakeChildProcess(4000 + spawned.length);
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        spawned[0].simulateError(new Error("transient ipc error"));
        // Error alone must NOT clear child or schedule a restart
        assert.equal(supervisor.getStatus().pid, 4000);
        assert.equal(supervisor.getStatus().restartCount, 0);

        spawned[0].simulateExit(1, null);
        spawned[0].emit("close", 1, null);

        assert.equal(supervisor.getStatus().restartCount, 1);
        await delay(80);
        assert.equal(spawned.length, 2);

        await supervisor.stop();
    });

    it("does not clear child reference or start replacement on child-process error without exit", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 3,
            baseRestartDelayMs: 25,
            spawnFn: () => {
                const child = new FakeChildProcess(4100 + spawned.length);
                spawned.push(child);
                return child;
            }
        });

        const first = supervisor.start();
        first.sendReady();
        first.simulateError(new Error("IPC channel error"));

        await delay(70);
        assert.equal(spawned.length, 1);
        assert.equal(supervisor.getStatus().pid, 4100);
        assert.equal(supervisor.getStatus().state, "running");
        assert.equal(supervisor.getStatus().restartCount, 0);
        // Calling start() must return the still-tracked child instead of spawning a second worker
        assert.equal(supervisor.start(), first);
        assert.equal(spawned.length, 1);

        await supervisor.stop();
    });

    it("handles failed async spawn (error followed by close without exit) and restarts cleanly", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 2,
            baseRestartDelayMs: 25,
            spawnFn: () => {
                const pid = spawned.length === 0 ? undefined : 4200 + spawned.length;
                const child = new FakeChildProcess(pid);
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        assert.equal(supervisor.getStatus().state, "starting");

        // Node emits error then close (no exit) when async spawn fails with pid === undefined
        spawned[0].simulateError(new Error("spawn ENOENT"));
        assert.equal(supervisor.getStatus().restartCount, 0);
        spawned[0].emit("close", -2, null);

        assert.equal(supervisor.getStatus().state, "restarting");
        assert.equal(supervisor.getStatus().restartCount, 1);
        assert.ok(
            logger.warns.some((line) => line.includes("spawn failed and closed")),
            "expected spawn failed and closed detail in restart warning"
        );
        assert.ok(
            logger.warns.some((line) => line.includes("spawn ENOENT")),
            "expected spawn ENOENT process error in restart warning"
        );

        await delay(65);
        assert.equal(spawned.length, 2);
        spawned[1].sendReady();
        assert.equal(supervisor.getStatus().state, "running");

        await supervisor.stop();
    });

    it("does not resolve stop() early after spawn error (pid undefined) before close arrives", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            shutdownTimeoutMs: 250,
            sigkillGraceMs: 250,
            spawnFn: () => {
                const child = new FakeChildProcess(undefined);
                // Realistic failed async spawn: SIGTERM does not emit exit because no process exists
                child.autoExitOnSigterm = false;
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        spawned[0].simulateError(new Error("spawn ENOENT"));

        let stopped = false;
        const stopPromise = supervisor.stop().then(() => {
            stopped = true;
        });

        // Before close arrives, terminateProcess()/stop() must NOT consider the child terminated
        await delay(50);
        assert.equal(stopped, false);
        assert.equal(supervisor.getStatus().state, "stopping");
        assert.equal(supervisor.getStatus().pid, null);
        assert.equal(spawned.length, 1);

        // Now close confirms the failed spawn lifecycle has finished
        spawned[0].emit("close", -2, null);
        await stopPromise;

        assert.equal(stopped, true);
        assert.equal(supervisor.getStatus().state, "stopped");
        assert.equal(supervisor.getStatus().terminationUnconfirmed, false);
        assert.equal(spawned.length, 1);
    });

    it("does not start a replacement on startup timeout after spawn error (pid undefined) until close confirms it", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            startupTimeoutMs: 80,
            shutdownTimeoutMs: 400,
            sigkillGraceMs: 400,
            baseRestartDelayMs: 20,
            maxRestarts: 2,
            spawnFn: () => {
                const pid = spawned.length === 0 ? undefined : 4250 + spawned.length;
                const child = new FakeChildProcess(pid);
                if (spawned.length === 0) {
                    child.autoExitOnSigterm = false;
                }
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        spawned[0].simulateError(new Error("spawn ENOENT"));

        // Wait past startupTimeoutMs while close has still NOT arrived
        await delay(130);
        assert.equal(spawned.length, 1);
        assert.equal(supervisor.getStatus().state, "starting");
        assert.equal(supervisor.getStatus().restartCount, 0);
        assert.deepEqual(spawned[0].signalsReceived, ["SIGTERM"]);

        // Close now confirms the failed spawn -> exactly ONE restart must be scheduled
        spawned[0].emit("close", -2, null);
        assert.equal(supervisor.getStatus().state, "restarting");
        assert.equal(supervisor.getStatus().restartCount, 1);

        await delay(45);
        assert.equal(spawned.length, 2);
        assert.equal(supervisor.getStatus().restartCount, 1);
        spawned[1].sendReady();
        assert.equal(supervisor.getStatus().state, "running");

        await supervisor.stop();
    });

    it("does not confirm termination on close without prior spawn error when pid is undefined", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 2,
            baseRestartDelayMs: 25,
            spawnFn: () => {
                const child = new FakeChildProcess(undefined);
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        spawned[0].emit("close", -2, null);

        await delay(60);
        assert.equal(spawned.length, 1);
        assert.equal(supervisor.getStatus().state, "starting");
        assert.equal(supervisor.getStatus().restartCount, 0);
        assert.ok(
            logger.warns.some((line) =>
                line.includes("close event received without confirmed exit")
            ),
            "expected warning for close without established spawn failure"
        );

        await supervisor.stop();
    });

    it("does not clear child or restart on close event without confirmed exit when child has a PID", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 2,
            baseRestartDelayMs: 25,
            spawnFn: () => {
                const child = new FakeChildProcess(4300 + spawned.length);
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        spawned[0].sendReady();
        spawned[0].emit("close", null, null);

        await delay(60);
        assert.equal(spawned.length, 1);
        assert.equal(supervisor.getStatus().pid, 4300);
        assert.equal(supervisor.getStatus().state, "running");
        assert.equal(supervisor.getStatus().restartCount, 0);
        assert.ok(
            logger.warns.some((line) =>
                line.includes("close event received without confirmed exit")
            ),
            "expected warning for close without confirmed exit"
        );

        await supervisor.stop();
    });

    it("does not start a replacement worker on kill-related error while original process may still be alive", async () => {
        const spawned = [];
        const fatalErrors = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            startupTimeoutMs: 30,
            shutdownTimeoutMs: 25,
            sigkillGraceMs: 35,
            baseRestartDelayMs: 20,
            maxRestarts: 3,
            onFatal: (error) => fatalErrors.push(error),
            spawnFn: () => {
                const child = new FakeChildProcess(4400 + spawned.length);
                child.kill = (signal) => {
                    child.signalsReceived.push(signal);
                    // Simulate kill emitting an error event without terminating the child
                    child.simulateError(new Error(`kill ${signal} EPERM`));
                    return true;
                };
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        assert.equal(spawned.length, 1);

        await delay(140);
        assert.equal(spawned.length, 1);
        assert.equal(supervisor.getStatus().pid, 4400);
        assert.equal(supervisor.getStatus().terminationUnconfirmed, true);
        assert.equal(supervisor.getStatus().state, "failed");
        assert.equal(fatalErrors.length, 1);
        assert.equal(supervisor.start(), null);
        assert.equal(spawned.length, 1);

        await assert.rejects(
            supervisor.stop(),
            /no exit event received within 35ms after SIGKILL/
        );
    });

    it("cancels pending restart on stop and shares stop completion across concurrent calls", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            maxRestarts: 3,
            baseRestartDelayMs: 60,
            spawnFn: () => {
                const child = new FakeChildProcess(5000 + spawned.length);
                child.sigtermExitDelayMs = 40;
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        let stop1Done = false;
        let stop2Done = false;
        const p1 = supervisor.stop().then(() => {
            stop1Done = true;
        });
        const p2 = supervisor.stop().then(() => {
            stop2Done = true;
        });

        // Neither caller may report shutdown complete before child exits
        await delay(15);
        assert.equal(stop1Done, false);
        assert.equal(stop2Done, false);
        assert.equal(spawned[0].exitCode, null);

        await Promise.all([p1, p2]);
        assert.equal(stop1Done, true);
        assert.equal(stop2Done, true);
        assert.equal(spawned[0].exitCode, 0);
        assert.equal(supervisor.getStatus().state, "stopped");
        assert.equal(spawned.length, 1);
    });

    it("escalates to SIGKILL and waits for child exit before resolving stop()", async () => {
        let child;
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            shutdownTimeoutMs: 40,
            sigkillGraceMs: 500,
            spawnFn: () => {
                child = new FakeChildProcess(6000);
                child.autoExitOnSigterm = false;
                child.sigkillExitDelayMs = 40;
                return child;
            }
        });

        supervisor.start();
        child.sendReady();

        let stopped = false;
        const stopPromise = supervisor.stop().then(() => {
            stopped = true;
        });

        // After SIGTERM timeout fires and SIGKILL is sent, child has NOT exited yet
        await delay(55);
        assert.deepEqual(child.signalsReceived, ["SIGTERM", "SIGKILL"]);
        assert.equal(child.signalCode, null);
        assert.equal(stopped, false);

        await stopPromise;
        assert.equal(stopped, true);
        assert.equal(child.signalCode, "SIGKILL");
        assert.equal(supervisor.getStatus().state, "stopped");
        assert.ok(
            logger.errors.some((line) => line.includes("SIGKILL")),
            "expected SIGKILL log"
        );
    });

    it("rejects stop() when SIGKILL returns false or throws without exit confirmation", async () => {
        for (const mode of ["returns_false", "throws"]) {
            const logger = createSilentLogger();
            let child;

            const supervisor = createWorkerSupervisor({
                logger,
                shutdownTimeoutMs: 25,
                sigkillGraceMs: 100,
                spawnFn: () => {
                    child = new FakeChildProcess(7000);
                    child.autoExitOnSigterm = false;
                    child.kill = (signal) => {
                        child.signalsReceived.push(signal);
                        if (signal === "SIGKILL") {
                            if (mode === "returns_false") return false;
                            throw new Error("EPERM");
                        }
                        return true;
                    };
                    return child;
                }
            });

            supervisor.start();
            child.sendReady();

            const firstStop = supervisor.stop();
            const secondStop = supervisor.stop();

            await assert.rejects(
                firstStop,
                mode === "returns_false"
                    ? /SIGKILL returned false/
                    : /SIGKILL threw "EPERM"/
            );
            // Concurrent stop() shares the exact same rejection and never reports success
            await assert.rejects(
                secondStop,
                /Failed to confirm termination/
            );

            assert.deepEqual(child.signalsReceived, ["SIGTERM", "SIGKILL"]);
            assert.equal(supervisor.getStatus().state, "failed");
            assert.equal(supervisor.getStatus().terminationUnconfirmed, true);
            assert.equal(supervisor.getStatus().pid, 7000);
        }
    });

    it("escalates immediately to SIGKILL when SIGTERM fails and still requires exit event", async () => {
        const logger = createSilentLogger();
        let child;

        const supervisor = createWorkerSupervisor({
            logger,
            shutdownTimeoutMs: 5000,
            sigkillGraceMs: 200,
            spawnFn: () => {
                child = new FakeChildProcess(7100);
                child.kill = (signal) => {
                    child.signalsReceived.push(signal);
                    if (signal === "SIGTERM") {
                        throw new Error("SIGTERM rejected");
                    }
                    if (signal === "SIGKILL") {
                        setTimeout(() => {
                            child.signalCode = "SIGKILL";
                            child.emit("exit", null, "SIGKILL");
                        }, 20);
                        return true;
                    }
                    return false;
                };
                return child;
            }
        });

        supervisor.start();
        child.sendReady();

        await supervisor.stop();
        assert.deepEqual(child.signalsReceived, ["SIGTERM", "SIGKILL"]);
        assert.equal(child.signalCode, "SIGKILL");
        assert.equal(supervisor.getStatus().state, "stopped");
        assert.equal(supervisor.getStatus().terminationUnconfirmed, false);
    });

    it("rejects stop() if no exit event arrives within sigkillGraceMs", async () => {
        const logger = createSilentLogger();
        let child;

        const supervisor = createWorkerSupervisor({
            logger,
            shutdownTimeoutMs: 25,
            sigkillGraceMs: 35,
            spawnFn: () => {
                child = new FakeChildProcess(7200);
                child.kill = (signal) => {
                    child.signalsReceived.push(signal);
                    // Never emit exit for either signal
                    return true;
                };
                return child;
            }
        });

        supervisor.start();
        child.sendReady();

        await assert.rejects(
            supervisor.stop(),
            /no exit event received within 35ms after SIGKILL/
        );
        assert.deepEqual(child.signalsReceived, ["SIGTERM", "SIGKILL"]);
        assert.equal(supervisor.getStatus().state, "failed");
        assert.equal(supervisor.getStatus().terminationUnconfirmed, true);
    });

    it("does not schedule a replacement worker after startup timeout when termination is unconfirmed", async () => {
        const spawned = [];
        const fatalErrors = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            startupTimeoutMs: 30,
            shutdownTimeoutMs: 25,
            sigkillGraceMs: 30,
            baseRestartDelayMs: 20,
            maxRestarts: 3,
            onFatal: (error) => fatalErrors.push(error),
            spawnFn: () => {
                const child = new FakeChildProcess(7300 + spawned.length);
                child.kill = (signal) => {
                    child.signalsReceived.push(signal);
                    return signal !== "SIGKILL";
                };
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        assert.equal(spawned.length, 1);

        await delay(120);
        assert.equal(spawned.length, 1);
        assert.deepEqual(spawned[0].signalsReceived, ["SIGTERM", "SIGKILL"]);
        assert.equal(fatalErrors.length, 1);
        assert.match(fatalErrors[0].message, /Cannot restart worker/);
        assert.equal(supervisor.getStatus().terminationUnconfirmed, true);
        assert.equal(supervisor.getStatus().state, "failed");
        assert.equal(supervisor.start(), null);
        assert.equal(spawned.length, 1);

        // stop() rejects immediately with the unconfirmed termination error (no extra wait)
        await assert.rejects(
            supervisor.stop(),
            /SIGKILL returned false/
        );
    });

    it("shares a single termination operation when stop() is called during startup-timeout termination (confirmed exit)", async () => {
        const spawned = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            startupTimeoutMs: 35,
            shutdownTimeoutMs: 50,
            sigkillGraceMs: 200,
            baseRestartDelayMs: 20,
            maxRestarts: 3,
            spawnFn: () => {
                const child = new FakeChildProcess(7500 + spawned.length);
                child.autoExitOnSigterm = false;
                child.sigkillExitDelayMs = 25;
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        assert.equal(spawned.length, 1);

        // Wait until startup timeout starts terminating (1 SIGTERM sent, exit pending)
        await delay(50);
        assert.deepEqual(spawned[0].signalsReceived, ["SIGTERM"]);

        // Call stop() while startup-timeout termination is already underway
        let stop1Done = false;
        let stop2Done = false;
        const p1 = supervisor.stop().then(() => {
            stop1Done = true;
        });
        const p2 = supervisor.stop().then(() => {
            stop2Done = true;
        });

        assert.equal(stop1Done, false);
        assert.equal(stop2Done, false);

        await Promise.all([p1, p2]);
        assert.equal(stop1Done, true);
        assert.equal(stop2Done, true);
        // Strictly one SIGTERM and one SIGKILL across both startup timeout and stop()
        assert.deepEqual(spawned[0].signalsReceived, ["SIGTERM", "SIGKILL"]);
        assert.equal(spawned[0].signalCode, "SIGKILL");
        assert.equal(supervisor.getStatus().state, "stopped");
        assert.equal(supervisor.getStatus().terminationUnconfirmed, false);

        // Ensure no replacement worker ever starts during/after shutdown
        await delay(50);
        assert.equal(spawned.length, 1);
    });

    it("shares a single termination operation when stop() is called during startup-timeout termination (unconfirmed exit)", async () => {
        const spawned = [];
        const fatalErrors = [];
        const logger = createSilentLogger();

        const supervisor = createWorkerSupervisor({
            logger,
            startupTimeoutMs: 35,
            shutdownTimeoutMs: 50,
            sigkillGraceMs: 40,
            baseRestartDelayMs: 20,
            maxRestarts: 3,
            onFatal: (error) => fatalErrors.push(error),
            spawnFn: () => {
                const child = new FakeChildProcess(7600 + spawned.length);
                child.kill = (signal) => {
                    child.signalsReceived.push(signal);
                    // Never emit exit for either signal
                    return true;
                };
                spawned.push(child);
                return child;
            }
        });

        supervisor.start();
        await delay(50);
        assert.deepEqual(spawned[0].signalsReceived, ["SIGTERM"]);

        const p1 = supervisor.stop();
        const p2 = supervisor.stop();

        const [err1, err2] = await Promise.all([
            p1.then(
                () => null,
                (err) => err
            ),
            p2.then(
                () => null,
                (err) => err
            )
        ]);

        assert.ok(err1 instanceof Error);
        assert.ok(err2 instanceof Error);
        assert.equal(err1, err2);
        assert.match(err1.message, /no exit event received within 40ms after SIGKILL/);
        // Strictly one SIGTERM and one SIGKILL across both startup timeout and stop()
        assert.deepEqual(spawned[0].signalsReceived, ["SIGTERM", "SIGKILL"]);
        assert.equal(supervisor.getStatus().state, "failed");
        assert.equal(supervisor.getStatus().terminationUnconfirmed, true);
        assert.equal(supervisor.getStatus().pid, 7600);
        // stop() owns shutdown, so onFatal is not redundantly fired during stop
        assert.equal(fatalErrors.length, 0);

        await delay(50);
        assert.equal(spawned.length, 1);
    });

    it("rechecks exit state after registering exit listener and sends no signal to an already-exited child", async () => {
        const logger = createSilentLogger();
        let child;

        const supervisor = createWorkerSupervisor({
            logger,
            shutdownTimeoutMs: 50,
            sigkillGraceMs: 50,
            spawnFn: () => {
                child = new FakeChildProcess(7400);
                const originalOnce = child.once.bind(child);
                child.once = (event, listener) => {
                    const result = originalOnce(event, listener);
                    if (event === "exit") {
                        // Simulate the child exiting right between the initial check and listener registration
                        child.exitCode = 0;
                    }
                    return result;
                };
                return child;
            }
        });

        supervisor.start();
        child.sendReady();
        const baselineExitListeners = child.listenerCount("exit");

        await supervisor.stop();
        assert.deepEqual(child.signalsReceived, []);
        assert.equal(child.listenerCount("exit"), baselineExitListeners);
        assert.equal(supervisor.getStatus().state, "stopped");
        assert.equal(supervisor.getStatus().terminationUnconfirmed, false);
    });

    it("completes real Node.js IPC readiness handshake and shutdown with an isolated dummy child", async () => {
        const logger = createSilentLogger();
        let readyPid = null;

        const supervisor = createWorkerSupervisor({
            logger,
            startupTimeoutMs: 5000,
            shutdownTimeoutMs: 2000,
            onReady: ({ pid }) => {
                readyPid = pid;
            },
            spawnFn: (_command, _args, options) =>
                spawn(
                    process.execPath,
                    [
                        "-e",
                        'setTimeout(() => { process.send({ type: "worker:ready" }); }, 30); setInterval(() => {}, 1000);'
                    ],
                    options
                )
        });

        const child = supervisor.start();
        assert.equal(supervisor.getStatus().state, "starting");

        await new Promise((resolve, reject) => {
            const deadline = Date.now() + 3000;
            const check = () => {
                if (supervisor.getStatus().isReady) return resolve();
                if (Date.now() > deadline) {
                    return reject(new Error("Timed out waiting for IPC ready"));
                }
                setTimeout(check, 15);
            };
            check();
        });

        assert.equal(readyPid, child.pid);
        assert.equal(supervisor.getStatus().state, "running");

        await supervisor.stop();
        assert.equal(supervisor.getStatus().state, "stopped");
        assert.ok(
            child.exitCode !== null || child.signalCode !== null,
            "expected real child process to have exited before stop() resolved"
        );
    });
});

describe("startDocumentWorker mandatory readiness checks", () => {
    it("throws a descriptive startup error when documentWorker lacks waitUntilReady()", async () => {
        const events = [];
        await assert.rejects(
            initializeWorker({
                connectMongo: async () => events.push("mongo"),
                connectRedisClient: async () => events.push("redis"),
                redis: { isReady: true },
                loadModules: async () => [
                    { default: {} },
                    { default: { waitUntilReady: async () => {} } },
                    {
                        startReconciliationLoop: () => {
                            events.push("reconcile");
                            return { stop: async () => {} };
                        }
                    }
                ],
                sendIpc: (msg) => events.push(`ipc:${msg.type}`),
                logger: createSilentLogger()
            }),
            /Document indexing worker is missing required waitUntilReady\(\) method/
        );

        assert.deepEqual(events, ["mongo", "redis"]);
    });

    it("throws a descriptive startup error when chatSummaryWorker lacks waitUntilReady()", async () => {
        const events = [];
        await assert.rejects(
            initializeWorker({
                connectMongo: async () => events.push("mongo"),
                connectRedisClient: async () => events.push("redis"),
                redis: { isReady: true },
                loadModules: async () => [
                    { default: { waitUntilReady: async () => {} } },
                    { default: {} },
                    {
                        startReconciliationLoop: () => {
                            events.push("reconcile");
                            return { stop: async () => {} };
                        }
                    }
                ],
                sendIpc: (msg) => events.push(`ipc:${msg.type}`),
                logger: createSilentLogger()
            }),
            /Chat summarization worker is missing required waitUntilReady\(\) method/
        );

        assert.deepEqual(events, ["mongo", "redis"]);
    });

    it("waits for both BullMQ readiness checks before starting reconciliation and sending worker:ready", async () => {
        const events = [];
        let resolveDocReady;
        let resolveSummaryReady;

        const docReady = new Promise((resolve) => {
            resolveDocReady = resolve;
        });
        const summaryReady = new Promise((resolve) => {
            resolveSummaryReady = resolve;
        });

        const initPromise = initializeWorker({
            connectMongo: async () => events.push("mongo"),
            connectRedisClient: async () => events.push("redis"),
            redis: { isReady: true },
            loadModules: async () => [
                {
                    default: {
                        waitUntilReady: async () => {
                            await docReady;
                            events.push("doc:ready");
                        }
                    }
                },
                {
                    default: {
                        waitUntilReady: async () => {
                            await summaryReady;
                            events.push("summary:ready");
                        }
                    }
                },
                {
                    startReconciliationLoop: () => {
                        events.push("reconcile:started");
                        return { stop: async () => {} };
                    }
                }
            ],
            sendIpc: (msg) => events.push(`ipc:${msg.type}`),
            logger: createSilentLogger()
        });

        await delay(20);
        // Only document worker finishes -> reconciliation and worker:ready MUST NOT run yet
        resolveDocReady();
        await delay(20);
        assert.deepEqual(events, ["mongo", "redis", "doc:ready"]);

        // Now summary worker finishes -> reconciliation starts, then worker:ready is sent
        resolveSummaryReady();
        await initPromise;

        assert.deepEqual(events, [
            "mongo",
            "redis",
            "doc:ready",
            "summary:ready",
            "reconcile:started",
            "ipc:worker:ready"
        ]);
    });

    it("waitForBullWorkersReady rejects when either readiness promise fails", async () => {
        await assert.rejects(
            waitForBullWorkersReady(
                { waitUntilReady: async () => {} },
                {
                    waitUntilReady: async () => {
                        throw new Error("BullMQ Redis auth failed");
                    }
                }
            ),
            /BullMQ Redis auth failed/
        );
    });
});
