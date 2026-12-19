import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../../services/api.js";
import AuthLayout from "../../components/AuthLayout.jsx";
import { Alert, Button, inputBaseClasses } from "../../components/UI.jsx";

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
          "If an account with that email exists, a password reset link has been sent.",
      );
      setEmail("");
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Unable to process your request. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Forgot password?"
      subtitle="Enter your registered email address and we'll send you a link to reset your password."
      footer={
        <>
          Remember your password?{" "}
          <Link
            to="/login"
            className="font-medium text-[#4F46E5] transition hover:text-[#4338CA] dark:text-[#818CF8] dark:hover:text-[#A5B4FC]"
          >
            Back to login
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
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

        {error && <Alert variant="error">{error}</Alert>}
        {success && <Alert variant="success">{success}</Alert>}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={loading}
          className="w-full"
        >
          {loading ? "Sending reset link..." : "Send reset link"}
        </Button>
      </form>
    </AuthLayout>
  );
}

export default ForgotPassword;
