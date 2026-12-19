import jwt from "jsonwebtoken";
import { createHash, randomBytes, randomUUID } from "node:crypto";

import userModel, { hashPassword } from "../models/user.model.js";
import redisClient from "../config/redis.js";
import {
    sendPasswordResetEmail,
    sendVerificationEmail
} from "../services/email.service.js";
import { verifyGoogleIdToken } from "../services/googleAuth.service.js";

const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;
const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const hashToken = (token) => {
    return createHash("sha256").update(token).digest("hex");
};

export const normalizeFrontendUrl = (value) =>
    (typeof value === "string" ? value.trim() : "").replace(/\/+$/, "") ||
    "http://localhost:5173";

const getFrontendBaseUrl = () => {
    return normalizeFrontendUrl(process.env.FRONTEND_URL);
};

export const getCookieOptions = () => {
    const isProduction = process.env.NODE_ENV === "production";
    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "none" : "lax",
        path: "/",
        maxAge: SESSION_TTL_SECONDS * 1000
    };
};

export const getClearCookieOptions = () => {
    const isProduction = process.env.NODE_ENV === "production";
    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "none" : "lax",
        path: "/"
    };
};

const issueAuthSession = async (res, user) => {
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

    res.cookie("token", token, getCookieOptions());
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
            await redisClient.set(`blacklist:${decoded.jti}`, "1", {
                EX: remainingTime
            });
        }
    } catch {
        // Invalid or expired tokens do not need blacklisting.
    }
};

const deriveGoogleUsername = (name, email) => {
    if (typeof name === "string" && name.trim()) {
        return name.trim().slice(0, 60);
    }
    const localPart = String(email || "").split("@")[0];
    return (localPart || "DevPilot User").slice(0, 60);
};

export const registerUser = async (req, res) => {
    try {
        const { username, email, password } = req.body || {};
        const trimmedUsername =
            typeof username === "string" ? username.trim() : "";
        const normalizedEmail =
            typeof email === "string" ? email.trim().toLowerCase() : "";

        if (!trimmedUsername) {
            return res.status(400).json({
                message: "Username is required"
            });
        }

        if (!normalizedEmail || !EMAIL_REGEX.test(normalizedEmail)) {
            return res.status(400).json({
                message: "Please provide a valid email address"
            });
        }

        if (typeof password !== "string" || password.length < 6) {
            return res.status(400).json({
                message: "Password must be at least 6 characters long"
            });
        }

        const existingUser = await userModel.findOne({
            email: normalizedEmail
        });

        if (existingUser) {
            if (existingUser.isEmailVerified === false) {
                return res.status(409).json({
                    message:
                        "An account with this email is already pending verification. Please check your email or resend the verification link.",
                    requiresEmailVerification: true
                });
            }

            return res.status(409).json({
                message: "User already exists"
            });
        }

        const rawVerificationToken = randomBytes(32).toString("hex");
        const hashedVerificationToken = hashToken(rawVerificationToken);

        const user = await userModel.create({
            username: trimmedUsername,
            email: normalizedEmail,
            password,
            authProviders: ["local"],
            isEmailVerified: false,
            emailVerificationToken: hashedVerificationToken,
            emailVerificationExpires: new Date(
                Date.now() + VERIFICATION_TOKEN_TTL_MS
            )
        });

        const verifyUrl = `${getFrontendBaseUrl()}/verify-email/${rawVerificationToken}`;

        try {
            await sendVerificationEmail({
                to: user.email,
                verifyUrl,
                username: user.username
            });
        } catch (emailError) {
            await userModel.deleteOne({ _id: user._id }).catch(() => {});

            console.error(
                "Registration verification email error:",
                emailError.message
            );

            return res.status(500).json({
                message:
                    "Unable to send verification email right now. Please try again later."
            });
        }

        return res.status(201).json({
            message:
                "Registration successful. Please check your email to verify your account before logging in.",
            requiresEmailVerification: true,
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                isEmailVerified: false
            }
        });
    } catch (error) {
        if (error?.code === 11000) {
            return res.status(409).json({
                message: "User already exists"
            });
        }

        console.error("Registration error:", error.message);

        return res.status(500).json({
            message: "Registration failed"
        });
    }
};

export const verifyEmail = async (req, res) => {
    try {
        const { token } = req.params;

        if (typeof token !== "string" || !token.trim()) {
            return res.status(400).json({
                message: "Invalid or expired verification token"
            });
        }

        const hashedToken = hashToken(token.trim());

        const verifiedUser = await userModel.findOneAndUpdate(
            {
                emailVerificationToken: hashedToken,
                emailVerificationExpires: { $gt: new Date() }
            },
            {
                $set: {
                    isEmailVerified: true,
                    emailVerificationToken: null,
                    emailVerificationExpires: null
                }
            },
            {
                returnDocument: "after"
            }
        );

        if (!verifiedUser) {
            return res.status(400).json({
                message: "Invalid or expired verification token"
            });
        }

        return res.status(200).json({
            message: "Email verified successfully. You can now log in."
        });
    } catch (error) {
        console.error("Verify email error:", error.message);

        return res.status(500).json({
            message: "Failed to verify email"
        });
    }
};

export const resendVerificationEmail = async (req, res) => {
    try {
        const { email } = req.body || {};

        if (typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
            return res.status(400).json({
                message: "Please provide a valid email address"
            });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const user = await userModel.findOne({ email: normalizedEmail });

        if (user && user.isEmailVerified === false) {
            const rawToken = randomBytes(32).toString("hex");
            const hashedToken = hashToken(rawToken);
            const prevToken = user.emailVerificationToken;
            const prevExpires = user.emailVerificationExpires;

            user.emailVerificationToken = hashedToken;
            user.emailVerificationExpires = new Date(
                Date.now() + VERIFICATION_TOKEN_TTL_MS
            );

            await user.save();

            const verifyUrl = `${getFrontendBaseUrl()}/verify-email/${rawToken}`;

            try {
                await sendVerificationEmail({
                    to: user.email,
                    verifyUrl,
                    username: user.username
                });
            } catch (emailError) {
                user.emailVerificationToken = prevToken;
                user.emailVerificationExpires = prevExpires;
                await user.save().catch(() => {});

                console.error(
                    "Resend verification email error:",
                    emailError.message
                );

                return res.status(500).json({
                    message:
                        "Unable to send verification email right now. Please try again later."
                });
            }
        }

        return res.status(200).json({
            message:
                "If an unverified account with that email exists, a verification link has been sent."
        });
    } catch (error) {
        console.error("Resend verification error:", error.message);

        return res.status(500).json({
            message: "Failed to resend verification email"
        });
    }
};

export const loginUser = async (req, res) => {
    try {
        const { email, password } = req.body || {};
        const normalizedEmail =
            typeof email === "string" ? email.trim().toLowerCase() : "";

        if (!normalizedEmail || typeof password !== "string" || !password) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const user = await userModel.findOne({ email: normalizedEmail });

        if (!user || !(await user.comparePassword(password))) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        // Reject newly registered unverified local accounts while keeping legacy undefined accounts allowed
        if (user.isEmailVerified === false) {
            return res.status(403).json({
                message: "Please verify your email before logging in.",
                requiresEmailVerification: true
            });
        }

        await issueAuthSession(res, user);

        return res.status(200).json({
            message: "Login successful"
        });
    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            message: "Login failed"
        });
    }
};

export const googleAuth = async (req, res) => {
    try {
        const { credential, confirmLink } = req.body || {};

        let googleIdentity;
        try {
            googleIdentity = await verifyGoogleIdToken(credential);
        } catch (verifyError) {
            return res.status(verifyError.statusCode || 401).json({
                message:
                    verifyError.message || "Google authentication failed"
            });
        }

        // 1. Lookup by immutable Google subject ID
        let user = await userModel.findOne({
            googleId: googleIdentity.googleId
        });

        if (user) {
            await issueAuthSession(res, user);

            return res.status(200).json({
                message: "Login successful"
            });
        }

        // 2. Lookup by verified normalized email
        const existingByEmail = await userModel.findOne({
            email: googleIdentity.email
        });

        if (existingByEmail) {
            if (
                existingByEmail.googleId &&
                existingByEmail.googleId !== googleIdentity.googleId
            ) {
                return res.status(409).json({
                    message:
                        "This email is already linked to a different Google account."
                });
            }

            // Unverified local account: require explicit confirmation before replacing unverified credentials
            if (existingByEmail.isEmailVerified === false) {
                if (confirmLink !== true) {
                    return res.status(409).json({
                        message:
                            "An unverified email/password account already exists for this email. Confirm account recovery to link your verified Google account and deactivate the unverified password.",
                        requiresAccountLinking: true,
                        email: googleIdentity.email
                    });
                }

                const recoveredUser = await userModel.findOneAndUpdate(
                    {
                        _id: existingByEmail._id,
                        isEmailVerified: false,
                        $or: [
                            { googleId: { $exists: false } },
                            { googleId: null }
                        ]
                    },
                    {
                        $set: {
                            googleId: googleIdentity.googleId,
                            authProviders: ["google"],
                            isEmailVerified: true,
                            emailVerificationToken: null,
                            emailVerificationExpires: null,
                            resetPasswordToken: null,
                            resetPasswordExpires: null
                        },
                        $unset: {
                            password: 1
                        },
                        $inc: {
                            tokenVersion: 1
                        }
                    },
                    {
                        returnDocument: "after"
                    }
                );

                if (!recoveredUser) {
                    return res.status(409).json({
                        message:
                            "Account linking could not be completed due to a concurrent update. Please try again."
                    });
                }

                await issueAuthSession(res, recoveredUser);

                return res.status(200).json({
                    message: "Google account linked successfully"
                });
            }

            // Verified local or grandfathered legacy account: safely link Google identity and keep existing password
            const linkedUser = await userModel.findOneAndUpdate(
                {
                    _id: existingByEmail._id,
                    $or: [
                        { googleId: { $exists: false } },
                        { googleId: null },
                        { googleId: googleIdentity.googleId }
                    ]
                },
                {
                    $set: {
                        googleId: googleIdentity.googleId,
                        isEmailVerified: true
                    },
                    $addToSet: {
                        authProviders: "google"
                    }
                },
                {
                    returnDocument: "after"
                }
            );

            if (!linkedUser) {
                return res.status(409).json({
                    message:
                        "This email is already linked to a different Google account."
                });
            }

            await issueAuthSession(res, linkedUser);

            return res.status(200).json({
                message: "Login successful"
            });
        }

        // 3. Create new Google user (no password required)
        const newUser = await userModel.create({
            username: deriveGoogleUsername(
                googleIdentity.name,
                googleIdentity.email
            ),
            email: googleIdentity.email,
            googleId: googleIdentity.googleId,
            authProviders: ["google"],
            isEmailVerified: true
        });

        await issueAuthSession(res, newUser);

        return res.status(200).json({
            message: "Login successful"
        });
    } catch (error) {
        if (error?.code === 11000) {
            return res.status(409).json({
                message:
                    "An account with this email or Google identity already exists. Please try signing in again."
            });
        }

        console.error("Google auth error:", error.message);

        return res.status(500).json({
            message: "Google authentication failed"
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

        res.clearCookie("token", getClearCookieOptions());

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
            const hashedToken = hashToken(rawToken);

            user.resetPasswordToken = hashedToken;
            user.resetPasswordExpires = new Date(
                Date.now() + RESET_TOKEN_TTL_MS
            );

            await user.save();

            const resetUrl = `${getFrontendBaseUrl()}/reset-password/${rawToken}`;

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
                    message:
                        "Unable to send password reset email right now. Please try again later."
                });
            }
        }

        return res.status(200).json({
            message:
                "If an account with that email exists, a password reset link has been sent."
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

        const hashedToken = hashToken(token.trim());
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
                $addToSet: {
                    authProviders: "local"
                },
                $inc: {
                    tokenVersion: 1
                }
            },
            {
                returnDocument: "after"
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

        res.clearCookie("token", getClearCookieOptions());

        return res.status(200).json({
            message:
                "Password reset successful. Please log in with your new password."
        });
    } catch (error) {
        console.error("Reset password error:", error.message);

        return res.status(500).json({
            message: "Failed to reset password"
        });
    }
};
