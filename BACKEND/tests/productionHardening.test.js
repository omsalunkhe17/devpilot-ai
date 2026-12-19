import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

process.env.JWT_TOKEN = "test-jwt-secret";
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.GROQ_API_KEY = "test-groq-secret-key";
process.env.PINECONE_API_KEY = "test-pinecone-key";
process.env.PINECONE_INDEX_HOST = "https://pinecone-test.invalid";

const backendRoot = path.resolve("BACKEND");
const importBackend = (relPath) =>
    import(pathToFileURL(path.join(backendRoot, relPath)).href);

const { default: app, normalizeFrontendUrl: normalizeAppOrigin } =
    await importBackend("src/app.js");
const {
    getClearCookieOptions,
    getCookieOptions,
    normalizeFrontendUrl: normalizeAuthOrigin
} = await importBackend("src/controllers/auth.controller.js");
const { globalErrorHandler } = await importBackend(
    "src/middleware/security.middleware.js"
);
const {
    createRateLimiter,
    getUserRateLimitKey
} = await importBackend("src/middleware/rateLimit.middleware.js");
const {
    buildPasswordResetEmailContent,
    buildVerificationEmailContent,
    escapeHtml
} = await importBackend("src/services/email.service.js");

const server = app.listen(0);
const baseUrl = `http://127.0.0.1:${server.address().port}`;

after(() => {
    server.close();
});

const makeMockRes = () => {
    const headers = {};
    return {
        statusCode: 200,
        body: null,
        headersSent: false,
        headers,
        set(k, v) {
            headers[k] = v;
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            this.headersSent = true;
            return this;
        }
    };
};

describe("Final production hardening (mocked / local Express)", () => {
    it("sets security headers, disables x-powered-by, and exposes minimal /health & /health/ready", async () => {
        const healthRes = await fetch(`${baseUrl}/health`);
        assert.equal(healthRes.status, 200);
        assert.equal(healthRes.headers.get("x-powered-by"), null);
        assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
        assert.equal(healthRes.headers.get("x-frame-options"), "DENY");
        assert.equal(
            healthRes.headers.get("cross-origin-opener-policy"),
            "same-origin-allow-popups"
        );
        const healthBody = await healthRes.json();
        assert.equal(healthBody.status, "ok");
        assert.equal(typeof healthBody.uptimeSeconds, "number");
        assert.deepEqual(Object.keys(healthBody).sort(), ["status", "uptimeSeconds"]);

        // Readiness returns 503 degraded when DB/Redis are not connected in unit test process
        const readyRes = await fetch(`${baseUrl}/health/ready`);
        assert.equal(readyRes.status, 503);
        const readyBody = await readyRes.json();
        assert.equal(readyBody.status, "degraded");
        assert.deepEqual(Object.keys(readyBody.dependencies).sort(), [
            "mongo",
            "redis"
        ]);
    });

    it("handles malformed JSON cleanly and hides internal errors/stacks in production", async () => {
        const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{not-valid-json"
        });
        assert.equal(badJsonRes.status, 400);
        const badJsonBody = await badJsonRes.json();
        assert.equal(badJsonBody.message, "Invalid JSON request body");

        const prevEnv = process.env.NODE_ENV;
        process.env.NODE_ENV = "production";
        try {
            const res = makeMockRes();
            globalErrorHandler(
                new Error("Secret DB password or stack leaked"),
                { method: "GET", originalUrl: "/api/workspaces" },
                res,
                () => {}
            );
            assert.equal(res.statusCode, 500);
            assert.equal(res.body.message, "Internal server error");
            assert.equal(res.body.stack, undefined);
        } finally {
            process.env.NODE_ENV = prevEnv;
        }
    });

    it("per-user rate limiter enforces 429 + Retry-After using authenticated userId and isolates users", async () => {
        const limiter = createRateLimiter({
            keyPrefix: "test-user-limit",
            windowSeconds: 60,
            maxRequests: 2,
            keyGenerator: getUserRateLimitKey,
            message: "Slow down"
        });

        const reqUserA = { user: { userId: "user-A" }, ip: "1.2.3.4" };
        const reqUserB = { user: { userId: "user-B" }, ip: "1.2.3.4" };

        let passed = 0;
        await limiter(reqUserA, makeMockRes(), () => { passed += 1; });
        await limiter(reqUserA, makeMockRes(), () => { passed += 1; });

        const blockedRes = makeMockRes();
        await limiter(reqUserA, blockedRes, () => { passed += 1; });

        assert.equal(passed, 2);
        assert.equal(blockedRes.statusCode, 429);
        assert.equal(blockedRes.headers["Retry-After"], "60");
        assert.equal(blockedRes.body.message, "Slow down");

        // Same IP, different authenticated user is NOT blocked
        let passedB = 0;
        await limiter(reqUserB, makeMockRes(), () => { passedB += 1; });
        assert.equal(passedB, 1);
    });

    it("email templates HTML-escape username and reject non-http(s) URLs", () => {
        assert.equal(
            escapeHtml('<a href="x">\'&</a>'),
            "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&lt;/a&gt;"
        );

        const verify = buildVerificationEmailContent({
            verifyUrl: "https://app.example.com/verify-email/abc?a=1&b=2",
            username: '<img src=x onerror="alert(1)">'
        });
        assert.ok(!verify.html.includes('<img src=x'));
        assert.ok(verify.html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
        assert.ok(verify.html.includes("a=1&amp;b=2"));

        const reset = buildPasswordResetEmailContent({
            resetUrl: "https://app.example.com/reset-password/xyz"
        });
        assert.ok(reset.html.includes("https://app.example.com/reset-password/xyz"));

        assert.throws(
            () =>
                buildVerificationEmailContent({
                    verifyUrl: "javascript:alert(1)",
                    username: "Alice"
                }),
            /http or https/
        );
    });

    it("uses SameSite=None/Secure cookies in production, Lax/non-Secure in dev, and matching clear options", async () => {
        const prevEnv = process.env.NODE_ENV;
        const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

        try {
            process.env.NODE_ENV = "production";
            assert.deepEqual(getCookieOptions(), {
                httpOnly: true,
                secure: true,
                sameSite: "none",
                path: "/",
                maxAge: sevenDaysMs
            });
            assert.deepEqual(getClearCookieOptions(), {
                httpOnly: true,
                secure: true,
                sameSite: "none",
                path: "/"
            });

            const prodLogoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
                method: "POST"
            });
            assert.equal(prodLogoutRes.status, 200);
            const prodSetCookie = prodLogoutRes.headers.get("set-cookie") || "";
            assert.match(prodSetCookie, /token=;/);
            assert.match(prodSetCookie, /HttpOnly/i);
            assert.match(prodSetCookie, /Secure/i);
            assert.match(prodSetCookie, /SameSite=None/i);
            assert.match(prodSetCookie, /Path=\//i);

            process.env.NODE_ENV = "development";
            assert.deepEqual(getCookieOptions(), {
                httpOnly: true,
                secure: false,
                sameSite: "lax",
                path: "/",
                maxAge: sevenDaysMs
            });
            assert.deepEqual(getClearCookieOptions(), {
                httpOnly: true,
                secure: false,
                sameSite: "lax",
                path: "/"
            });

            const devLogoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
                method: "POST"
            });
            assert.equal(devLogoutRes.status, 200);
            const devSetCookie = devLogoutRes.headers.get("set-cookie") || "";
            assert.match(devSetCookie, /token=;/);
            assert.match(devSetCookie, /HttpOnly/i);
            assert.doesNotMatch(devSetCookie, /;\s*Secure/i);
            assert.match(devSetCookie, /SameSite=Lax/i);
            assert.match(devSetCookie, /Path=\//i);
        } finally {
            process.env.NODE_ENV = prevEnv;
        }
    });

    it("normalizes FRONTEND_URL consistently across app.js CORS and auth.controller.js", async () => {
        for (const fn of [normalizeAppOrigin, normalizeAuthOrigin]) {
            assert.equal(
                fn("  https://devpilot-ai-gamma.vercel.app///  "),
                "https://devpilot-ai-gamma.vercel.app"
            );
            assert.equal(
                fn("https://devpilot-ai-gamma.vercel.app/"),
                "https://devpilot-ai-gamma.vercel.app"
            );
            assert.equal(
                fn("   "),
                "http://localhost:5173"
            );
            assert.equal(fn(undefined), "http://localhost:5173");
        }

        const prevFrontendUrl = process.env.FRONTEND_URL;
        process.env.FRONTEND_URL = "  https://devpilot-ai-gamma.vercel.app///  ";
        let corsServer;
        try {
            const appUrl =
                pathToFileURL(path.join(backendRoot, "src/app.js")).href +
                `?corsTest=${Date.now()}`;
            const { default: prodApp } = await import(appUrl);
            corsServer = prodApp.listen(0);
            const corsBaseUrl = `http://127.0.0.1:${corsServer.address().port}`;

            const res = await fetch(`${corsBaseUrl}/health`, {
                headers: {
                    Origin: "https://devpilot-ai-gamma.vercel.app"
                }
            });
            assert.equal(res.status, 200);
            assert.equal(
                res.headers.get("access-control-allow-origin"),
                "https://devpilot-ai-gamma.vercel.app"
            );
            assert.equal(
                res.headers.get("access-control-allow-credentials"),
                "true"
            );
        } finally {
            if (corsServer) corsServer.close();
            if (prevFrontendUrl === undefined) {
                delete process.env.FRONTEND_URL;
            } else {
                process.env.FRONTEND_URL = prevFrontendUrl;
            }
        }
    });
});
