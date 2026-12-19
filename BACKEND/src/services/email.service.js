import nodemailer from "nodemailer";

export const escapeHtml = (value = "") =>
    String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

const validateHttpUrl = (rawUrl) => {
    let parsed;
    try {
        parsed = new URL(String(rawUrl));
    } catch {
        throw new Error("Invalid email action URL");
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Email action URL must use http or https protocol");
    }

    return parsed.toString();
};

const getEmailTransporter = () => {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT || 587);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !user || !pass) {
        throw new Error("SMTP email configuration is missing");
    }

    const secure =
        process.env.SMTP_SECURE === "true" || port === 465;

    return nodemailer.createTransport({
        host,
        port,
        secure,
        auth: {
            user,
            pass
        }
    });
};

export const buildPasswordResetEmailContent = ({ resetUrl }) => {
    const safeUrl = validateHttpUrl(resetUrl);
    const escapedUrl = escapeHtml(safeUrl);

    return {
        subject: "DevPilot AI — Reset your password",
        text: [
            "You requested a password reset for your DevPilot AI account.",
            "",
            "Reset your password using this link (valid for 15 minutes):",
            safeUrl,
            "",
            "If you did not request this, you can safely ignore this email."
        ].join("\n"),
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #111827;">
                <h2 style="color: #4f46e5;">DevPilot AI Password Reset</h2>
                <p>You requested a password reset for your DevPilot AI account.</p>
                <p>Click the button below to set a new password. This link expires in <strong>15 minutes</strong>.</p>
                <p style="margin: 24px 0;">
                    <a
                        href="${escapedUrl}"
                        style="display: inline-block; background-color: #4f46e5; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 8px; font-weight: 600;"
                    >
                        Reset Password
                    </a>
                </p>
                <p style="font-size: 13px; color: #64748b;">
                    If you did not request a password reset, you can safely ignore this email.
                </p>
            </div>
        `
    };
};

export const buildVerificationEmailContent = ({ verifyUrl, username = "" }) => {
    const safeUrl = validateHttpUrl(verifyUrl);
    const escapedUrl = escapeHtml(safeUrl);
    const cleanUsername = typeof username === "string" ? username.trim() : "";
    const textGreeting = cleanUsername ? ` ${cleanUsername}` : "";
    const htmlGreeting = cleanUsername ? ` ${escapeHtml(cleanUsername)}` : "";

    return {
        subject: "DevPilot AI — Verify your email address",
        text: [
            `Hi${textGreeting},`,
            "",
            "Welcome to DevPilot AI! Please verify your email address to activate your account.",
            "",
            "Verify your email using this link (valid for 24 hours):",
            safeUrl,
            "",
            "If you did not create a DevPilot AI account, you can safely ignore this email."
        ].join("\n"),
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #111827;">
                <h2 style="color: #4f46e5;">Verify your DevPilot AI email</h2>
                <p>Hi${htmlGreeting},</p>
                <p>Thanks for signing up for DevPilot AI. Please verify your email address to finish creating your account.</p>
                <p>Click the button below to verify your email. This link expires in <strong>24 hours</strong>.</p>
                <p style="margin: 24px 0;">
                    <a
                        href="${escapedUrl}"
                        style="display: inline-block; background-color: #4f46e5; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 8px; font-weight: 600;"
                    >
                        Verify Email
                    </a>
                </p>
                <p style="font-size: 13px; color: #64748b;">
                    If you did not create this account, you can safely ignore this email.
                </p>
            </div>
        `
    };
};

export const sendPasswordResetEmail = async ({ to, resetUrl }) => {
    if (!to || !resetUrl) {
        throw new Error("Recipient email and reset URL are required");
    }

    const transporter = getEmailTransporter();
    const from = process.env.EMAIL_FROM || process.env.SMTP_USER;
    const content = buildPasswordResetEmailContent({ resetUrl });

    await transporter.sendMail({
        from,
        to,
        ...content
    });
};

export const sendVerificationEmail = async ({ to, verifyUrl, username = "" }) => {
    if (!to || !verifyUrl) {
        throw new Error("Recipient email and verification URL are required");
    }

    const transporter = getEmailTransporter();
    const from = process.env.EMAIL_FROM || process.env.SMTP_USER;
    const content = buildVerificationEmailContent({ verifyUrl, username });

    await transporter.sendMail({
        from,
        to,
        ...content
    });
};
