import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../../services/api.js";

function ForgotPassword() {
    const [email, setEmail] = useState("");
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();

        const trimmedEmail = email.trim();

        if (!trimmedEmail) {
            setError("Please enter your email address.");
            return;
        }

        try {
            setLoading(true);
            setError("");
            setSuccess("");

            const response = await api.post("/auth/forgot-password", {
                email: trimmedEmail,
            });

            setSuccess(
                response.data?.message ||
                "If an account with that email exists, a password reset link has been sent."
            );
            setEmail("");
        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Unable to process your request. Please try again."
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
                    <h2 className="text-2xl font-semibold">Forgot password</h2>
                    <p className="text-sm text-zinc-400 mt-2 mb-6">
                        Enter your registered email address and we will send you a link to reset your password.
                    </p>

                    <form onSubmit={handleSubmit} className="space-y-4">
                        <div>
                            <label
                                htmlFor="email"
                                className="block text-sm text-zinc-300 mb-2"
                            >
                                Email
                            </label>
                            <input
                                id="email"
                                type="email"
                                placeholder="you@example.com"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className="w-full bg-zinc-950 border border-zinc-700 rounded-xl px-4 py-3 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20 transition"
                                required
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
                            disabled={loading}
                            className="w-full bg-violet-600 hover:bg-violet-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-medium rounded-xl py-3 transition"
                        >
                            {loading ? "Sending reset link..." : "Send reset link"}
                        </button>
                    </form>

                    <p className="text-center text-sm text-zinc-400 mt-6">
                        Remember your password?{" "}
                        <Link
                            to="/login"
                            className="text-violet-400 hover:text-violet-300 font-medium"
                        >
                            Back to login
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

export default ForgotPassword;
