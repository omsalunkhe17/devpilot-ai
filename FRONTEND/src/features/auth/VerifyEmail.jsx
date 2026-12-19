import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api from "../../services/api.js";
import AuthLayout from "../../components/AuthLayout.jsx";
import { Alert } from "../../components/UI.jsx";
import {
  IconAlertCircle,
  IconCheckCircle,
  IconSpinner,
} from "../../components/Icons.jsx";

// Deduplicate single-use token verification across React StrictMode double-mounts
const verificationRequestCache = new Map();

const verifyTokenOnce = (token) => {
  if (!verificationRequestCache.has(token)) {
    const request = api
      .post(`/auth/verify-email/${token}`)
      .then((response) => ({
        ok: true,
        message:
          response.data?.message ||
          "Email verified successfully. You can now log in.",
      }))
      .catch((error) => ({
        ok: false,
        message:
          error.response?.data?.message ||
          "This verification link is invalid or has expired.",
      }));

    verificationRequestCache.set(token, request);
  }

  return verificationRequestCache.get(token);
};

function VerifyEmail() {
  const { token } = useParams();
  const [status, setStatus] = useState(token ? "loading" : "error");
  const [message, setMessage] = useState(
    token ? "" : "Invalid verification link.",
  );

  useEffect(() => {
    if (!token) return;

    let cancelled = false;

    verifyTokenOnce(token).then((result) => {
      if (cancelled) return;
      setStatus(result.ok ? "success" : "error");
      setMessage(result.message);
    });

    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <AuthLayout
      title="Email verification"
      subtitle={
        status === "loading"
          ? "Please wait while we confirm your email address."
          : status === "success"
            ? "Your account is verified and ready to use."
            : "We couldn't verify your email address."
      }
    >
      {status === "loading" && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-line bg-subtle/50 px-4 py-8 text-center">
          <IconSpinner className="h-7 w-7 text-[#4F46E5] dark:text-[#818CF8]" />
          <p className="mt-3 text-sm text-ink-secondary">
            Verifying your email address...
          </p>
        </div>
      )}

      {status === "success" && (
        <div className="space-y-5">
          <div className="flex justify-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#BBF7D0] bg-[#F0FDF4] text-[#16A34A] dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-400">
              <IconCheckCircle className="h-6 w-6" />
            </div>
          </div>

          <Alert variant="success">{message}</Alert>

          <Link
            to="/login"
            className="flex h-11 w-full items-center justify-center rounded-xl bg-[#4F46E5] text-sm font-medium text-white shadow-dp-xs transition hover:bg-[#4338CA]"
          >
            Continue to login
          </Link>
        </div>
      )}

      {status === "error" && (
        <div className="space-y-5">
          <div className="flex justify-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] dark:border-red-500/25 dark:bg-red-500/10 dark:text-red-400">
              <IconAlertCircle className="h-6 w-6" />
            </div>
          </div>

          <Alert variant="error">{message}</Alert>

          <div className="flex flex-col gap-2.5">
            <Link
              to="/login"
              className="flex h-11 w-full items-center justify-center rounded-xl bg-[#4F46E5] text-sm font-medium text-white shadow-dp-xs transition hover:bg-[#4338CA]"
            >
              Go to login
            </Link>
            <Link
              to="/register"
              className="flex h-10 w-full items-center justify-center rounded-xl border border-line bg-surface text-sm font-medium text-ink transition hover:bg-subtle"
            >
              Create a new account
            </Link>
          </div>
        </div>
      )}
    </AuthLayout>
  );
}

export default VerifyEmail;
