import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";

process.env.JWT_TOKEN = "test-jwt-secret-key";
process.env.GOOGLE_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com";
process.env.FRONTEND_URL = "http://localhost:5173";
process.env.SMTP_HOST = "smtp.example.invalid";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "noreply@example.invalid";
process.env.SMTP_PASS = "test-smtp-pass";

const backendRoot = path.resolve("BACKEND");
const importBackend = (relPath) =>
    import(pathToFileURL(path.join(backendRoot, relPath)).href);

const { default: express } = await importBackend(
    "node_modules/express/index.js"
);
const { default: cookieParser } = await importBackend(
    "node_modules/cookie-parser/index.js"
);
const { default: mongoose } = await importBackend(
    "node_modules/mongoose/index.js"
);
const { default: nodemailer } = await importBackend(
    "node_modules/nodemailer/dist/esm/nodemailer.js"
);
const { OAuth2Client } = await importBackend(
    "node_modules/google-auth-library/build/src/index.js"
);

const { default: redisClient } = await importBackend("src/config/redis.js");
const { default: userModel, hashPassword } = await importBackend(
    "src/models/user.model.js"
);
const { default: authRouter } = await importBackend("src/routes/auth.routes.js");

// ---- In-memory Redis mock ----
const redisKv = new Map();
Object.defineProperty(redisClient, "isReady", {
    get: () => true,
    configurable: true
});
redisClient.get = async (k) => (redisKv.has(k) ? redisKv.get(k) : null);
redisClient.set = async (k, v) => {
    redisKv.set(k, String(v));
    return "OK";
};
redisClient.incr = async (k) => {
    const next = Number(redisKv.get(k) || 0) + 1;
    redisKv.set(k, String(next));
    return next;
};
redisClient.expire = async () => 1;

// ---- Nodemailer mock ----
let sentEmails = [];
let failNextEmail = false;
nodemailer.createTransport = () => ({
    sendMail: async (mail) => {
        if (failNextEmail) {
            throw new Error("SMTP connection refused");
        }
        sentEmails.push(mail);
        return { messageId: `mock-${sentEmails.length}` };
    }
});

// ---- Google OAuth2Client mock ----
let verifyTokenBehavior = async () => {
    throw new Error("Mock verifyIdToken not configured");
};
OAuth2Client.prototype.verifyIdToken = async (opts) => {
    const payload = await verifyTokenBehavior(opts);
    return {
        getPayload: () => payload
    };
};

// ---- In-memory User store & Mongoose model mocks ----
const users = [];
const bcryptModule = await importBackend("node_modules/bcryptjs/index.js");
const bcrypt = bcryptModule.default;

const wrapUserDoc = (raw) => {
    const doc = {
        ...raw,
        async comparePassword(candidate) {
            if (!this.password || typeof candidate !== "string" || !candidate) {
                return false;
            }
            return bcrypt.compare(candidate, this.password);
        },
        async save() {
            const idx = users.findIndex((u) => String(u._id) === String(this._id));
            if (idx !== -1) {
                users[idx] = this;
            }
            return this;
        }
    };
    return doc;
};

const matchesFilter = (user, filter = {}) => {
    for (const [key, val] of Object.entries(filter)) {
        if (key === "$or") {
            const anyMatch = val.some((clause) => matchesFilter(user, clause));
            if (!anyMatch) return false;
            continue;
        }
        if (val && typeof val === "object" && !(val instanceof mongoose.Types.ObjectId)) {
            if ("$gt" in val) {
                if (!user[key] || !(user[key] > val.$gt)) return false;
                continue;
            }
            if ("$exists" in val) {
                const exists = user[key] !== undefined;
                if (exists !== val.$exists) return false;
                continue;
            }
        }
        if (val === null) {
            if (user[key] !== null && user[key] !== undefined) return false;
            continue;
        }
        if (String(user[key]) !== String(val)) {
            return false;
        }
    }
    return true;
};

userModel.findOne = async (filter) => {
    return users.find((u) => matchesFilter(u, filter)) || null;
};

userModel.findById = (id) => ({
    select(fields) {
        const found = users.find((u) => String(u._id) === String(id)) || null;
        const projected = found ? { ...found } : null;
        if (projected && fields === "-password") {
            delete projected.password;
        }
        return {
            lean: async () => projected,
            then: (resolve, reject) => Promise.resolve(projected).then(resolve, reject)
        };
    }
});

userModel.create = async (data) => {
    if (users.some((u) => u.email === data.email)) {
        const err = new Error("Duplicate email");
        err.code = 11000;
        throw err;
    }
    if (data.googleId && users.some((u) => u.googleId === data.googleId)) {
        const err = new Error("Duplicate googleId");
        err.code = 11000;
        throw err;
    }

    const hashedPassword = data.password
        ? await hashPassword(data.password)
        : undefined;

    const created = wrapUserDoc({
        _id: new mongoose.Types.ObjectId(),
        username: data.username,
        email: data.email,
        ...(hashedPassword ? { password: hashedPassword } : {}),
        ...(data.googleId ? { googleId: data.googleId } : {}),
        authProviders: data.authProviders || ["local"],
        ...(data.isEmailVerified !== undefined
            ? { isEmailVerified: data.isEmailVerified }
            : {}),
        emailVerificationToken: data.emailVerificationToken ?? null,
        emailVerificationExpires: data.emailVerificationExpires ?? null,
        resetPasswordToken: null,
        resetPasswordExpires: null,
        tokenVersion: data.tokenVersion ?? 0
    });
    users.push(created);
    return created;
};

let concurrentHook = null;
userModel.findOneAndUpdate = async (filter, update) => {
    if (concurrentHook) {
        await concurrentHook();
    }
    const idx = users.findIndex((u) => matchesFilter(u, filter));
    if (idx === -1) return null;

    const target = users[idx];
    if (update.$set) {
        Object.assign(target, update.$set);
    }
    if (update.$unset) {
        for (const k of Object.keys(update.$unset)) {
            delete target[k];
        }
    }
    if (update.$addToSet) {
        for (const [k, v] of Object.entries(update.$addToSet)) {
            const arr = Array.isArray(target[k]) ? target[k] : [];
            if (!arr.includes(v)) arr.push(v);
            target[k] = arr;
        }
    }
    if (update.$inc?.tokenVersion) {
        target.tokenVersion = (target.tokenVersion ?? 0) + update.$inc.tokenVersion;
    }
    return target;
};

userModel.deleteOne = async ({ _id }) => {
    const idx = users.findIndex((u) => String(u._id) === String(_id));
    if (idx !== -1) users.splice(idx, 1);
    return { deletedCount: idx !== -1 ? 1 : 0 };
};

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/auth", authRouter);

const server = app.listen(0);
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

const extractTokenFromCookie = (res) => {
    const header = res.headers.get("set-cookie");
    if (!header) return null;
    return header.split(";")[0];
};

beforeEach(() => {
    redisKv.clear();
    users.length = 0;
    sentEmails = [];
    failNextEmail = false;
    concurrentHook = null;
    verifyTokenBehavior = async () => {
        throw new Error("Unexpected verifyIdToken call");
    };
});

after(() => {
    server.close();
});

describe("Traditional Registration & Email Verification", () => {
    it("registers a new user with hashed verification token, sends email, and issues no JWT cookie", async () => {
        const res = await fetch(`${baseUrl}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: "Alice",
                email: "  ALICE@Example.com ",
                password: "password123"
            })
        });

        assert.equal(res.status, 201);
        assert.equal(extractTokenFromCookie(res), null);

        const body = await res.json();
        assert.equal(body.requiresEmailVerification, true);
        assert.equal(body.user.email, "alice@example.com");
        assert.equal(body.user.isEmailVerified, false);

        assert.equal(users.length, 1);
        assert.equal(users[0].isEmailVerified, false);
        assert.deepEqual(users[0].authProviders, ["local"]);
        assert.equal(sentEmails.length, 1);

        const match = sentEmails[0].text.match(/\/verify-email\/([a-f0-9]{64})/);
        assert.ok(match);
        const rawToken = match[1];
        assert.notEqual(users[0].emailVerificationToken, rawToken);
        assert.equal(
            users[0].emailVerificationToken,
            createHash("sha256").update(rawToken).digest("hex")
        );
    });

    it("rejects invalid inputs, duplicate emails, and rolls back on SMTP failure", async () => {
        // Missing fields & invalid email & short password
        const rMissing = await fetch(`${baseUrl}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({})
        });
        assert.equal(rMissing.status, 400);

        const rBadEmail = await fetch(`${baseUrl}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: "Bob",
                email: "not-an-email",
                password: "password123"
            })
        });
        assert.equal(rBadEmail.status, 400);

        const rShortPw = await fetch(`${baseUrl}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: "Bob",
                email: "bob@example.com",
                password: "123"
            })
        });
        assert.equal(rShortPw.status, 400);

        // Email failure cleans up created user
        failNextEmail = true;
        const rSmtpFail = await fetch(`${baseUrl}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: "Bob",
                email: "bob@example.com",
                password: "password123"
            })
        });
        assert.equal(rSmtpFail.status, 500);
        assert.equal(users.length, 0);

        // Duplicate unverified email returns 409 without creating duplicate
        failNextEmail = false;
        await fetch(`${baseUrl}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: "Bob",
                email: "bob@example.com",
                password: "password123"
            })
        });
        const rDup = await fetch(`${baseUrl}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: "Bob2",
                email: "bob@example.com",
                password: "otherpassword"
            })
        });
        assert.equal(rDup.status, 409);
        assert.equal(users.length, 1);
    });

    it("verifies email once, rejects expired/invalid/reused tokens, and rate-limits resend", async () => {
        await fetch(`${baseUrl}/api/auth/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                username: "Carol",
                email: "carol@example.com",
                password: "password123"
            })
        });

        const firstToken = sentEmails[0].text.match(
            /\/verify-email\/([a-f0-9]{64})/
        )[1];

        // Resend rotates token & invalidates old token
        const rResend = await fetch(`${baseUrl}/api/auth/resend-verification`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "carol@example.com" })
        });
        assert.equal(rResend.status, 200);
        const secondToken = sentEmails[1].text.match(
            /\/verify-email\/([a-f0-9]{64})/
        )[1];
        assert.notEqual(firstToken, secondToken);

        // Old token fails
        const rOld = await fetch(
            `${baseUrl}/api/auth/verify-email/${firstToken}`,
            { method: "POST" }
        );
        assert.equal(rOld.status, 400);

        // Invalid token fails
        const rInvalid = await fetch(
            `${baseUrl}/api/auth/verify-email/bad-token`,
            { method: "POST" }
        );
        assert.equal(rInvalid.status, 400);

        // Expired token fails
        const savedExpiry = users[0].emailVerificationExpires;
        users[0].emailVerificationExpires = new Date(Date.now() - 1000);
        const rExpired = await fetch(
            `${baseUrl}/api/auth/verify-email/${secondToken}`,
            { method: "POST" }
        );
        assert.equal(rExpired.status, 400);
        users[0].emailVerificationExpires = savedExpiry;

        // Valid token succeeds once
        const rVerify = await fetch(
            `${baseUrl}/api/auth/verify-email/${secondToken}`,
            { method: "POST" }
        );
        assert.equal(rVerify.status, 200);
        assert.equal(users[0].isEmailVerified, true);
        assert.equal(users[0].emailVerificationToken, null);

        // Reuse rejected
        const rReuse = await fetch(
            `${baseUrl}/api/auth/verify-email/${secondToken}`,
            { method: "POST" }
        );
        assert.equal(rReuse.status, 400);

        // Generic response for non-existent email & rate limiting
        for (let i = 0; i < 4; i++) {
            const r = await fetch(`${baseUrl}/api/auth/resend-verification`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: `unknown${i}@example.com` })
            });
            assert.equal(r.status, 200);
        }
        const rRateLimited = await fetch(
            `${baseUrl}/api/auth/resend-verification`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: "unknown99@example.com" })
            }
        );
        assert.equal(rRateLimited.status, 429);
    });
});

describe("Traditional Login & Legacy Compatibility", () => {
    it("blocks unverified new users, allows verified and grandfathered legacy users, and handles passwordless Google users", async () => {
        // New unverified user
        await userModel.create({
            username: "NewLocal",
            email: "newlocal@example.com",
            password: "password123",
            isEmailVerified: false
        });
        const rUnverified = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: "newlocal@example.com",
                password: "password123"
            })
        });
        assert.equal(rUnverified.status, 403);
        const jUnverified = await rUnverified.json();
        assert.equal(jUnverified.requiresEmailVerification, true);

        // Wrong password
        const rWrong = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: "newlocal@example.com",
                password: "wrong"
            })
        });
        assert.equal(rWrong.status, 401);

        // Legacy grandfathered user (isEmailVerified === undefined)
        await userModel.create({
            username: "Legacy",
            email: "legacy@example.com",
            password: "password123"
        });
        const rLegacy = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: "LEGACY@example.com",
                password: "password123"
            })
        });
        assert.equal(rLegacy.status, 200);
        assert.ok(extractTokenFromCookie(rLegacy));

        // Google-only user without password fails password login safely
        await userModel.create({
            username: "GoogleOnly",
            email: "googleonly@example.com",
            googleId: "google-sub-1",
            authProviders: ["google"],
            isEmailVerified: true
        });
        const rGooglePw = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: "googleonly@example.com",
                password: "anypassword"
            })
        });
        assert.equal(rGooglePw.status, 401);
    });
});

describe("Google Authentication & Account Linking", () => {
    it("rejects invalid tokens, wrong audience, invalid issuer, and unverified Google emails", async () => {
        verifyTokenBehavior = async () => {
            throw new Error("Bad signature");
        };
        const rBad = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "bad-jwt" })
        });
        assert.equal(rBad.status, 401);

        verifyTokenBehavior = async () => ({
            aud: "different-client-id",
            iss: "https://accounts.google.com",
            sub: "sub-1",
            email: "user@gmail.com",
            email_verified: true
        });
        const rAud = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "wrong-aud" })
        });
        assert.equal(rAud.status, 401);

        verifyTokenBehavior = async () => ({
            aud: process.env.GOOGLE_CLIENT_ID,
            iss: "https://evil.example.com",
            sub: "sub-1",
            email: "user@gmail.com",
            email_verified: true
        });
        const rIss = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "wrong-iss" })
        });
        assert.equal(rIss.status, 401);

        verifyTokenBehavior = async () => ({
            aud: process.env.GOOGLE_CLIENT_ID,
            iss: "https://accounts.google.com",
            sub: "sub-1",
            email: "user@gmail.com",
            email_verified: false
        });
        const rUnverified = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "unverified-email" })
        });
        assert.equal(rUnverified.status, 403);
    });

    it("authenticates Gmail and Google Workspace users and creates/logs in accounts without trusting body email", async () => {
        // New Gmail user (frontend tries spoofing email in body -> ignored)
        verifyTokenBehavior = async () => ({
            aud: process.env.GOOGLE_CLIENT_ID,
            iss: "https://accounts.google.com",
            sub: "gmail-sub-123",
            email: "real.user@gmail.com",
            email_verified: true,
            name: "Real Gmail User"
        });

        const rGmail = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                credential: "valid-gmail-token",
                email: "spoofed@admin.com",
                email_verified: true
            })
        });
        assert.equal(rGmail.status, 200);
        const cookie1 = extractTokenFromCookie(rGmail);
        assert.ok(cookie1);
        assert.equal(users.length, 1);
        assert.equal(users[0].email, "real.user@gmail.com");
        assert.equal(users[0].googleId, "gmail-sub-123");
        assert.deepEqual(users[0].authProviders, ["google"]);
        assert.equal(users[0].password, undefined);

        // Repeat login finds same user without duplicating
        const rGmailAgain = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "valid-gmail-token" })
        });
        assert.equal(rGmailAgain.status, 200);
        assert.equal(users.length, 1);

        // Google Workspace account (custom domain with hd)
        verifyTokenBehavior = async () => ({
            aud: process.env.GOOGLE_CLIENT_ID,
            iss: "accounts.google.com",
            sub: "ws-sub-456",
            email: "eng@acme-corp.io",
            email_verified: true,
            name: "Acme Engineer",
            hd: "acme-corp.io"
        });
        const rWorkspace = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "valid-workspace-token" })
        });
        assert.equal(rWorkspace.status, 200);
        assert.equal(users.length, 2);
        assert.equal(users[1].email, "eng@acme-corp.io");
    });

    it("safely links verified local accounts and requires explicit confirmation for unverified local accounts", async () => {
        // Verified local user -> safe automatic linking preserving password
        const verifiedLocal = await userModel.create({
            username: "VerifiedLocal",
            email: "verified@example.com",
            password: "localPassword123",
            isEmailVerified: true,
            authProviders: ["local"]
        });

        verifyTokenBehavior = async () => ({
            aud: process.env.GOOGLE_CLIENT_ID,
            iss: "https://accounts.google.com",
            sub: "verified-google-sub",
            email: "verified@example.com",
            email_verified: true
        });

        const rLinkVerified = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "token-for-verified" })
        });
        assert.equal(rLinkVerified.status, 200);
        assert.equal(verifiedLocal.googleId, "verified-google-sub");
        assert.ok(verifiedLocal.authProviders.includes("local"));
        assert.ok(verifiedLocal.authProviders.includes("google"));
        assert.equal(
            await verifiedLocal.comparePassword("localPassword123"),
            true
        );

        // Google ID mismatch rejected without modifying account
        verifyTokenBehavior = async () => ({
            aud: process.env.GOOGLE_CLIENT_ID,
            iss: "https://accounts.google.com",
            sub: "different-google-sub",
            email: "verified@example.com",
            email_verified: true
        });
        const rMismatch = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "token-mismatch" })
        });
        assert.equal(rMismatch.status, 409);
        assert.equal(verifiedLocal.googleId, "verified-google-sub");

        // Unverified local account -> must NOT silently delete password without confirmLink
        const unverifiedLocal = await userModel.create({
            username: "UnverifiedLocal",
            email: "unverified@example.com",
            password: "attackerPassword123",
            isEmailVerified: false,
            authProviders: ["local"]
        });
        const originalPwHash = unverifiedLocal.password;

        verifyTokenBehavior = async () => ({
            aud: process.env.GOOGLE_CLIENT_ID,
            iss: "https://accounts.google.com",
            sub: "owner-google-sub",
            email: "unverified@example.com",
            email_verified: true
        });

        const rChallenge = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "token-unverified" })
        });
        assert.equal(rChallenge.status, 409);
        const jChallenge = await rChallenge.json();
        assert.equal(jChallenge.requiresAccountLinking, true);
        // Password and verification status remain untouched!
        assert.equal(unverifiedLocal.password, originalPwHash);
        assert.equal(unverifiedLocal.isEmailVerified, false);

        // Explicit confirmation recovers account safely
        const rConfirm = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                credential: "token-unverified",
                confirmLink: true
            })
        });
        assert.equal(rConfirm.status, 200);
        assert.equal(unverifiedLocal.isEmailVerified, true);
        assert.equal(unverifiedLocal.googleId, "owner-google-sub");
        assert.deepEqual(unverifiedLocal.authProviders, ["google"]);
        assert.equal(unverifiedLocal.password, undefined);
        assert.equal(unverifiedLocal.tokenVersion, 1);
    });

    it("rejects concurrent account-linking race cleanly", async () => {
        const target = await userModel.create({
            username: "RaceUser",
            email: "race@example.com",
            password: "password123",
            isEmailVerified: true,
            authProviders: ["local"]
        });

        verifyTokenBehavior = async () => ({
            aud: process.env.GOOGLE_CLIENT_ID,
            iss: "https://accounts.google.com",
            sub: "race-sub-1",
            email: "race@example.com",
            email_verified: true
        });

        // Simulate concurrent writer linking a different googleId right before atomic update
        concurrentHook = async () => {
            target.googleId = "other-sub-won";
            concurrentHook = null;
        };

        const rRace = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "race-token" })
        });
        assert.equal(rRace.status, 409);
        assert.equal(target.googleId, "other-sub-won");
    });
});

describe("Sessions, Logout, and Google-Only Password Setup Regression", () => {
    it("supports get-me, logout blacklist, and Google-only user setting a password via reset flow", async () => {
        verifyTokenBehavior = async () => ({
            aud: process.env.GOOGLE_CLIENT_ID,
            iss: "https://accounts.google.com",
            sub: "google-reset-sub",
            email: "googlereset@example.com",
            email_verified: true,
            name: "Google Reset User"
        });

        const rGoogle = await fetch(`${baseUrl}/api/auth/google`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ credential: "valid-token" })
        });
        assert.equal(rGoogle.status, 200);
        const cookie1 = extractTokenFromCookie(rGoogle);

        // /get-me works without returning password
        const rMe = await fetch(`${baseUrl}/api/auth/get-me`, {
            headers: { Cookie: cookie1 }
        });
        assert.equal(rMe.status, 200);
        const jMe = await rMe.json();
        assert.equal(jMe.user.email, "googlereset@example.com");
        assert.equal("password" in jMe.user, false);

        // Google-only user sets a local password via forgot/reset password
        const rForgot = await fetch(`${baseUrl}/api/auth/forgot-password`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "googlereset@example.com" })
        });
        assert.equal(rForgot.status, 200);
        const resetToken = sentEmails[0].text.match(
            /\/reset-password\/([a-f0-9]{64})/
        )[1];

        const rReset = await fetch(
            `${baseUrl}/api/auth/reset-password/${resetToken}`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    password: "newLocalPassword123",
                    confirmPassword: "newLocalPassword123"
                })
            }
        );
        assert.equal(rReset.status, 200);
        assert.ok(users[0].authProviders.includes("google"));
        assert.ok(users[0].authProviders.includes("local"));

        // Old session tokenVersion=0 is now invalidated
        const rStale = await fetch(`${baseUrl}/api/auth/get-me`, {
            headers: { Cookie: cookie1 }
        });
        assert.equal(rStale.status, 401);

        // New email/password login succeeds
        const rLocalLogin = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                email: "googlereset@example.com",
                password: "newLocalPassword123"
            })
        });
        assert.equal(rLocalLogin.status, 200);
        const cookie2 = extractTokenFromCookie(rLocalLogin);

        // Logout blacklists cookie2
        const rLogout = await fetch(`${baseUrl}/api/auth/logout`, {
            method: "POST",
            headers: { Cookie: cookie2 }
        });
        assert.equal(rLogout.status, 200);

        const rAfterLogout = await fetch(`${baseUrl}/api/auth/get-me`, {
            headers: { Cookie: cookie2 }
        });
        assert.equal(rAfterLogout.status, 401);
    });
});
