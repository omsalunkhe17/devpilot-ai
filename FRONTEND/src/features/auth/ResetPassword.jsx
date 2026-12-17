import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import api from "../../services/api.js";

function ResetPassword() {
    const { token } = useParams();
    const navigate = useNavigate();

    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!success) return;

        const timerId = setTimeout(() => {
            navigate("/login", {
                replace: true,
                state: {
                    successMessage:
                        "Password reset successful. Please log in with your new password.",
                },
            });
        }, 1500);

        return () => clearTimeout(timerId);
    }, [success, navigate]);

    const handleSubmit = async (e) => {
        e.preventDefault();

        if (password.length < 6) {
            setError("Password must be at least 6 characters long.");
            return;
        }

        if (password !== confirmPassword) {
            setError("Passwords do not match.");
            return;
        }

        try {
            setLoading(true);
            setError("");
            setSuccess("");

            const response = await api.post(`/auth/reset-password/${token}`, {
                password,
                confirmPassword,
            });

            setSuccess(
                response.data?.message ||
                "Password reset successful. Redirecting to login..."
            );
            setPassword("");
            setConfirmPassword("");
        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Failed to reset password. Please request a new reset link."
            );
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-zinc-950 text-white flex items-center justify-center px-4 py-10">
            <div className="w-full max-w-md">
                <div className="text-center mb-8">
                    <h1 className="text-3xl font-bold tracking-tight">
                        DevPilot <span className="text-violet-400">AI</span>
                    </h1>
                    <p className="text-zinc-400 mt-2">
                        Your AI-powered developer workspace
                    </p>
                </div>

                <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-7 shadow-xl">
                    <h2 className="text-2xl font-semibold">Reset password</h2>
                    <p className="text-sm text-zinc-400 mt-2 mb-6">
                        Choose a new password for your DevPilot AI account.
                    </p>

                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div>
                            <label
                                htmlFor="password"
                                className="block text-sm text-zinc-300 mb-2"
                            >
                                New Password
                            </label>
                            <input
                                id="password"
                                type="password"
                                placeholder="At least 6 characters"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                minLength={6}
                                className="w-full bg-zinc-950 border border-zinc-700 rounded-xl px-4 py-3 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 transition"
                                required
                                disabled={Boolean(success)}
                            />
                        </div>

                        <div>
                            <label
                                htmlFor="confirmPassword"
                                className="block text-sm text-zinc-300 mb-2"
                            >
                                Confirm New Password
                            </label>
                            <input
                                id="confirmPassword"
                                type="password"
                                placeholder="Re-enter your new password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                minLength={6}
                                className="w-full bg-zinc-950 border border-zinc-700 rounded-xl px-4 py-3 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 transition"
                                required
                                disabled={Boolean(success)}
                            />
                        </div>

                        {error && (
                            <p className="text-sm text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg p-3">
                                {error}
                            </p>
                        )}

                        {success && (
                            <p className="text-sm text-green-400 bg-green-400/10 border border-green-400/20 rounded-lg p-3">
                                {success}
                            </p>
                        )}

                        <button
                            type="submit"
                            disabled={loading || Boolean(success)}
                            className="w-full bg-violet-600 hover:bg-violet-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-medium rounded-xl py-3 transition"
                        >
                            {loading ? "Resetting password..." : "Reset password"}
                        </button>
                    </form>

                    <p className="text-center text-sm text-zinc-400 mt-6">
                        Need a new link?{" "}
                        <Link
                            to="/forgot-password"
                            className="text-violet-400 hover:text-violet-300 font-medium"
                        >
                            Request reset link
                        </Link>
                    </p>
                </div>

                <p className="text-center text-xs text-zinc-600 mt-6">
                    Built for developers, powered by AI.
                </p>
            </div>
        </div>
    );
}

export default ResetPassword;
