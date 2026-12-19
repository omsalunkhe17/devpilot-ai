import { useState } from "react";
import { useDispatch } from "react-redux";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { setUser } from "./authSlice.js";
import api from "../../services/api.js";
import GoogleAuthButton from "../../components/GoogleAuthButton.jsx";
import AuthLayout from "../../components/AuthLayout.jsx";
import {
  Alert,
  Button,
  PasswordInput,
  inputBaseClasses,
} from "../../components/UI.jsx";

function Login() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const successMessage = location.state?.successMessage || "";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const [needsVerification, setNeedsVerification] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState("");

  const handleLogin = async (e) => {
    e.preventDefault();

    try {
      setLoading(true);
      setError("");
      setNeedsVerification(false);
      setResendMessage("");

      await api.post("/auth/login", {
        email: email.trim(),
        password,
      });

      const userResponse = await api.get("/auth/get-me");

      dispatch(setUser(userResponse.data.user));
      navigate("/");
    } catch (err) {
      const responseData = err.response?.data;

      if (
        err.response?.status === 403 &&
        responseData?.requiresEmailVerification
      ) {
        setNeedsVerification(true);
        setError("Please verify your email before logging in.");
      } else {
        setError(responseData?.message || "Login failed. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || resending) return;

    try {
      setResending(true);
      setResendMessage("");

      const response = await api.post("/auth/resend-verification", {
        email: trimmedEmail,
      });

      setResendMessage(
        response.data?.message ||
          "If an unverified account exists, a verification link has been sent.",
      );
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Failed to resend verification email. Please try again.",
      );
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Log in to continue to your workspaces and documents."
      footer={
        <>
          Don&apos;t have an account?{" "}
          <Link
            to="/register"
            className="font-medium text-[#4F46E5] transition hover:text-[#4338CA] dark:text-[#818CF8] dark:hover:text-[#A5B4FC]"
          >
            Create account
          </Link>
        </>
      }
    >
      <GoogleAuthButton disabled={loading} />

      <div className="my-6 flex items-center gap-3">
        <div className="h-px flex-1 bg-line" />
        <span className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
          or continue with email
        </span>
        <div className="h-px flex-1 bg-line" />
      </div>

      <form onSubmit={handleLogin} className="space-y-4">
        <div>
          <label
            htmlFor="email"
            className="mb-1.5 block text-sm font-medium text-ink"
          >
            Email address
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputBaseClasses}
            required
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor="password"
              className="block text-sm font-medium text-ink"
            >
              Password
            </label>

            <Link
              to="/forgot-password"
              className="text-xs font-medium text-[#2563EB] transition hover:text-[#1D4ED8] dark:text-[#60A5FA] dark:hover:text-[#93C5FD]"
            >
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        {successMessage && !error && (
          <Alert variant="success">{successMessage}</Alert>
        )}

        {error && (
          <div className="space-y-2">
            <Alert variant="error">{error}</Alert>

            {needsVerification && (
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resending || !email.trim()}
                className="text-xs font-medium text-[#2563EB] transition hover:underline disabled:opacity-60 dark:text-[#60A5FA]"
              >
                {resending
                  ? "Resending verification email..."
                  : "Resend verification email"}
              </button>
            )}
          </div>
        )}

        {resendMessage && <Alert variant="success">{resendMessage}</Alert>}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={loading}
          className="w-full"
        >
          {loading ? "Logging in..." : "Log in"}
        </Button>
      </form>
    </AuthLayout>
  );
}

export default Login;
