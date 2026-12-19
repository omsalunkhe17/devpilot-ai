import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../../services/api.js";
import GoogleAuthButton from "../../components/GoogleAuthButton.jsx";
import AuthLayout from "../../components/AuthLayout.jsx";
import {
  Alert,
  Button,
  PasswordInput,
  inputBaseClasses,
} from "../../components/UI.jsx";
import { IconMail } from "../../components/Icons.jsx";

function Register() {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const [registeredEmail, setRegisteredEmail] = useState("");
  const [verificationNotice, setVerificationNotice] = useState("");
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState("");

  const handleRegister = async (e) => {
    e.preventDefault();

    if (!username.trim()) {
      setError("Please enter a username.");
      return;
    }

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
      setResendMessage("");

      const trimmedEmail = email.trim().toLowerCase();

      await api.post("/auth/register", {
        username: username.trim(),
        email: trimmedEmail,
        password,
      });

      setRegisteredEmail(trimmedEmail);
      setVerificationNotice(
        "Your account has been created. Please check your email and verify your address before logging in.",
      );
      setPassword("");
      setConfirmPassword("");
    } catch (err) {
      const responseData = err.response?.data;

      if (
        err.response?.status === 409 &&
        responseData?.requiresEmailVerification
      ) {
        setRegisteredEmail(email.trim().toLowerCase());
      }

      setError(
        responseData?.message || "Registration failed. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    const targetEmail = registeredEmail || email.trim().toLowerCase();
    if (!targetEmail || resending) return;

    try {
      setResending(true);
      setResendMessage("");
      setError("");

      const response = await api.post("/auth/resend-verification", {
        email: targetEmail,
      });

      setResendMessage(
        response.data?.message ||
          "Verification email sent. Please check your inbox.",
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
      title={verificationNotice ? "Check your inbox" : "Create your account"}
      subtitle={
        verificationNotice
          ? "One quick step before you sign in."
          : "Start organizing your project docs and chatting with AI."
      }
      footer={
        <>
          Already have an account?{" "}
          <Link
            to="/login"
            className="font-medium text-[#4F46E5] transition hover:text-[#4338CA] dark:text-[#818CF8] dark:hover:text-[#A5B4FC]"
          >
            Log in
          </Link>
        </>
      }
    >
      {verificationNotice ? (
        <div className="space-y-4">
          <div className="flex flex-col items-center rounded-xl border border-line bg-subtle/60 px-4 py-5 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--teal-border)] bg-[var(--teal-soft)] text-[var(--teal-text)]">
              <IconMail className="h-5 w-5" />
            </div>
            {registeredEmail && (
              <p className="mt-3 text-sm font-medium text-ink">
                {registeredEmail}
              </p>
            )}
            <p className="mt-1.5 text-sm leading-5 text-ink-secondary">
              {verificationNotice}
            </p>
          </div>

          {resendMessage && <Alert variant="info">{resendMessage}</Alert>}
          {error && <Alert variant="error">{error}</Alert>}

          <Button
            variant="secondary"
            size="lg"
            loading={resending}
            onClick={handleResendVerification}
            className="w-full"
          >
            {resending ? "Resending..." : "Resend verification email"}
          </Button>

          <Link
            to="/login"
            className="flex h-11 w-full items-center justify-center rounded-xl bg-[#4F46E5] text-sm font-medium text-white shadow-dp-xs transition hover:bg-[#4338CA]"
          >
            Go to login
          </Link>
        </div>
      ) : (
        <>
          <GoogleAuthButton disabled={loading} />

          <div className="my-6 flex items-center gap-3">
            <div className="h-px flex-1 bg-line" />
            <span className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
              or register with email
            </span>
            <div className="h-px flex-1 bg-line" />
          </div>

          <form onSubmit={handleRegister} className="space-y-4">
            <div>
              <label
                htmlFor="username"
                className="mb-1.5 block text-sm font-medium text-ink"
              >
                Username
              </label>
              <input
                id="username"
                type="text"
                autoComplete="username"
                placeholder="Enter your username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className={inputBaseClasses}
                required
              />
            </div>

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
              <label
                htmlFor="password"
                className="mb-1.5 block text-sm font-medium text-ink"
              >
                Password
              </label>
              <PasswordInput
                id="password"
                autoComplete="new-password"
                placeholder="At least 6 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={6}
                required
              />
            </div>

            <div>
              <label
                htmlFor="confirmPassword"
                className="mb-1.5 block text-sm font-medium text-ink"
              >
                Confirm password
              </label>
              <PasswordInput
                id="confirmPassword"
                autoComplete="new-password"
                placeholder="Re-enter your password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={6}
                required
              />
            </div>

            {error && (
              <div className="space-y-2">
                <Alert variant="error">{error}</Alert>

                {registeredEmail && (
                  <button
                    type="button"
                    onClick={handleResendVerification}
                    disabled={resending}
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
              {loading ? "Creating account..." : "Create account"}
            </Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}

export default Register;
