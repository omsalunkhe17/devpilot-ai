
import express from "express";

import {
    registerUser,
    loginUser,
    getMe,
    logoutUser,
    forgotPassword,
    resetPassword
} from "../controllers/auth.controller.js";

import { authUser } from "../middleware/auth.middleware.js";
import { createRateLimiter } from "../middleware/rateLimit.middleware.js";

const router = express.Router();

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
    message: "Too many password reset requests for this email. Please try again later."
});

const resetPasswordIpLimiter = createRateLimiter({
    keyPrefix: "reset-password-ip",
    windowSeconds: 15 * 60,
    maxRequests: 10,
    message: "Too many password reset attempts. Please try again later."
});

router.post("/register", registerUser);
router.post("/login", loginUser);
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
