
import jwt from "jsonwebtoken";
import { createHash, randomBytes, randomUUID } from "node:crypto";

import userModel, { hashPassword } from "../models/user.model.js";
import redisClient from "../config/redis.js";
import { sendPasswordResetEmail } from "../services/email.service.js";

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const hashResetToken = (token) => {
    return createHash("sha256").update(token).digest("hex");
};

const blacklistCurrentCookieToken = async (req) => {
    const token = req.cookies?.token;

    if (!token) {
        return;
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_TOKEN);
        const remainingTime = decoded.exp - Math.floor(Date.now() / 1000);

        if (decoded.jti && remainingTime > 0 && redisClient.isReady) {
            await redisClient.set(
                `blacklist:${decoded.jti}`,
                "1",
                { EX: remainingTime }
            );
        }
    } catch {
        // Invalid or expired tokens do not need blacklisting.
    }
};

export const registerUser = async (req, res) => {
    try {
        const { username, email, password } = req.body;

        const existingUser = await userModel.findOne({ email });

        if (existingUser) {
            return res.status(409).json({
                message: "User already exists"
            });
        }

        const user = await userModel.create({
            username,
            email,
            password
        });

        return res.status(201).json({
            message: "Registration successful",
            user: {
                id: user._id,
                username: user.username,
                email: user.email
            }
        });
    } catch (error) {
        return res.status(500).json({
            message: "Registration failed"
        });
    }
};

export const loginUser = async (req, res) => {
    try {
        const { email, password } = req.body;

        const user = await userModel.findOne({ email });

        if (!user || !(await user.comparePassword(password))) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const tokenVersion = user.tokenVersion ?? 0;

        if (redisClient.isReady) {
            await redisClient.set(
                `user_token_version:${user._id}`,
                String(tokenVersion),
                { EX: SESSION_TTL_SECONDS }
            );
        }

        const token = jwt.sign(
            {
                userId: user._id,
                email: user.email,
                jti: randomUUID(),
                tokenVersion
            },
            process.env.JWT_TOKEN,
            { expiresIn: "7d" }
        );

        res.cookie("token", token, {
            httpOnly: true,
            maxAge: 7 * 24 * 60 * 60 * 1000
        });

        return res.status(200).json({
            message: "Login successful"
        });
    } catch (error) {
        return res.status(500).json({
            message: "Login failed"
        });
    }
};

export const getMe = async (req, res) => {
    try {
        const user = await userModel
            .findById(req.user.userId)
            .select("-password");

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        return res.status(200).json({ user });
    } catch (error) {
        return res.status(500).json({
            message: "Failed to get user"
        });
    }
};

export const logoutUser = async (req, res) => {
    try {
        await blacklistCurrentCookieToken(req);

        res.clearCookie("token", {
            httpOnly: true,
            path: "/"
        });

        return res.status(200).json({
            message: "Logout successful"
        });
    } catch (error) {
        return res.status(500).json({
            message: "Logout failed"
        });
    }
};

export const forgotPassword = async (req, res) => {
    try {
        const { email } = req.body || {};

        if (typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
            return res.status(400).json({
                message: "Please provide a valid email address"
            });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const user = await userModel.findOne({ email: normalizedEmail });

        if (user) {
            const rawToken = randomBytes(32).toString("hex");
            const hashedToken = hashResetToken(rawToken);

            user.resetPasswordToken = hashedToken;
            user.resetPasswordExpires = new Date(
                Date.now() + RESET_TOKEN_TTL_MS
            );

            await user.save();

            const frontendBaseUrl = (
                process.env.FRONTEND_URL || "http://localhost:5173"
            ).replace(/\/+$/, "");

            const resetUrl = `${frontendBaseUrl}/reset-password/${rawToken}`;

            try {
                await sendPasswordResetEmail({
                    to: user.email,
                    resetUrl
                });
            } catch (emailError) {
                user.resetPasswordToken = null;
                user.resetPasswordExpires = null;
                await user.save();

                console.error(
                    "Forgot password email error:",
                    emailError.message
                );

                return res.status(500).json({
                    message: "Unable to send password reset email right now. Please try again later."
                });
            }
        }

        return res.status(200).json({
            message: "If an account with that email exists, a password reset link has been sent."
        });
    } catch (error) {
        console.error("Forgot password error:", error.message);

        return res.status(500).json({
            message: "Failed to process forgot password request"
        });
    }
};

export const resetPassword = async (req, res) => {
    try {
        const { token } = req.params;
        const { password, confirmPassword } = req.body || {};

        if (typeof token !== "string" || !token.trim()) {
            return res.status(400).json({
                message: "Invalid or expired password reset token"
            });
        }

        if (typeof password !== "string" || password.length < 6) {
            return res.status(400).json({
                message: "Password must be at least 6 characters long"
            });
        }

        if (password !== confirmPassword) {
            return res.status(400).json({
                message: "Passwords do not match"
            });
        }

        const hashedToken = hashResetToken(token.trim());
        const hashedPassword = await hashPassword(password);

        const updatedUser = await userModel.findOneAndUpdate(
            {
                resetPasswordToken: hashedToken,
                resetPasswordExpires: { $gt: new Date() }
            },
            {
                $set: {
                    password: hashedPassword,
                    resetPasswordToken: null,
                    resetPasswordExpires: null
                },
                $inc: {
                    tokenVersion: 1
                }
            },
            {
                new: true
            }
        );

        if (!updatedUser) {
            return res.status(400).json({
                message: "Invalid or expired password reset token"
            });
        }

        if (redisClient.isReady) {
            await redisClient.set(
                `user_token_version:${updatedUser._id}`,
                String(updatedUser.tokenVersion),
                { EX: SESSION_TTL_SECONDS }
            );
        }

        await blacklistCurrentCookieToken(req);

        res.clearCookie("token", {
            httpOnly: true,
            path: "/"
        });

        return res.status(200).json({
            message: "Password reset successful. Please log in with your new password."
        });
    } catch (error) {
        console.error("Reset password error:", error.message);

        return res.status(500).json({
            message: "Failed to reset password"
        });
    }
};
