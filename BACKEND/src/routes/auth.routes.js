import express from "express";

import {
    registerUser,
    verifyEmail,
    resendVerificationEmail,
    loginUser,
    googleAuth,
    getMe,
    logoutUser,
    forgotPassword,
    resetPassword
} from "../controllers/auth.controller.js";

import { authUser } from "../middleware/auth.middleware.js";
import { createRateLimiter } from "../middleware/rateLimit.middleware.js";

const router = express.Router();

const registerIpLimiter = createRateLimiter({
    keyPrefix: "register-ip",
    windowSeconds: 15 * 60,
    maxRequests: 10,
    message: "Too many registration attempts. Please try again later."
});

const loginIpLimiter = createRateLimiter({
    keyPrefix: "login-ip",
    windowSeconds: 15 * 60,
    maxRequests: 20,
    message: "Too many login attempts. Please try again later."
});

const googleAuthIpLimiter = createRateLimiter({
    keyPrefix: "google-auth-ip",
    windowSeconds: 15 * 60,
    maxRequests: 20,
    message: "Too many Google sign-in attempts. Please try again later."
});

const verifyEmailIpLimiter = createRateLimiter({
    keyPrefix: "verify-email-ip",
    windowSeconds: 15 * 60,
    maxRequests: 20,
    message: "Too many verification attempts. Please try again later."
});

const resendVerificationIpLimiter = createRateLimiter({
    keyPrefix: "resend-verification-ip",
    windowSeconds: 15 * 60,
    maxRequests: 5,
    message: "Too many verification email requests. Please try again later."
});

const resendVerificationEmailLimiter = createRateLimiter({
    keyPrefix: "resend-verification-email",
    windowSeconds: 15 * 60,
    maxRequests: 3,
    keyGenerator: (req) => {
        const email = req.body?.email;
        return typeof email === "string" ? email.trim().toLowerCase() : null;
    },
    message:
        "Too many verification email requests for this email. Please try again later."
});

const forgotPasswordIpLimiter = createRateLimiter({
    keyPrefix: "forgot-password-ip",
    windowSeconds: 15 * 60,
    maxRequests: 5,
    message: "Too many password reset requests. Please try again later."
});

const forgotPasswordEmailLimiter = createRateLimiter({
    keyPrefix: "forgot-password-email",
    windowSeconds: 15 * 60,
    maxRequests: 3,
    keyGenerator: (req) => {
        const email = req.body?.email;
        return typeof email === "string" ? email.trim().toLowerCase() : null;
    },
    message:
        "Too many password reset requests for this email. Please try again later."
});

const resetPasswordIpLimiter = createRateLimiter({
    keyPrefix: "reset-password-ip",
    windowSeconds: 15 * 60,
    maxRequests: 10,
    message: "Too many password reset attempts. Please try again later."
});

router.post("/register", registerIpLimiter, registerUser);
router.post("/verify-email/:token", verifyEmailIpLimiter, verifyEmail);
router.post(
    "/resend-verification",
    resendVerificationIpLimiter,
    resendVerificationEmailLimiter,
    resendVerificationEmail
);
router.post("/login", loginIpLimiter, loginUser);
router.post("/google", googleAuthIpLimiter, googleAuth);
router.get("/get-me", authUser, getMe);
router.post("/logout", logoutUser);
router.post(
    "/forgot-password",
    forgotPasswordIpLimiter,
    forgotPasswordEmailLimiter,
    forgotPassword
);
router.post(
    "/reset-password/:token",
    resetPasswordIpLimiter,
    resetPassword
);

export default router;
