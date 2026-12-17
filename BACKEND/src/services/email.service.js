import nodemailer from "nodemailer";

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

export const sendPasswordResetEmail = async ({ to, resetUrl }) => {
    if (!to || !resetUrl) {
        throw new Error("Recipient email and reset URL are required");
    }

    const transporter = getEmailTransporter();
    const from = process.env.EMAIL_FROM || process.env.SMTP_USER;

    await transporter.sendMail({
        from,
        to,
        subject: "DevPilot AI — Reset your password",
        text: [
            "You requested a password reset for your DevPilot AI account.",
            "",
            `Reset your password using this link (valid for 15 minutes):`,
            resetUrl,
            "",
            "If you did not request this, you can safely ignore this email."
        ].join("\n"),
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; color: #18181b;">
                <h2 style="color: #6d28d9;">DevPilot AI Password Reset</h2>
                <p>You requested a password reset for your DevPilot AI account.</p>
                <p>Click the button below to set a new password. This link expires in <strong>15 minutes</strong>.</p>
                <p style="margin: 24px 0;">
                    <a
                        href="${resetUrl}"
                        style="display: inline-block; background-color: #7c3aed; color: #ffffff; text-decoration: none; padding: 12px 20px; border-radius: 8px; font-weight: 600;"
                    >
                        Reset Password
                    </a>
                </p>
                <p style="font-size: 13px; color: #52525b;">
                    If you did not request a password reset, you can safely ignore this email.
                </p>
            </div>
        `
    });
};
