import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import api from "../../services/api.js";
import AuthLayout from "../../components/AuthLayout.jsx";
import { Alert, Button, PasswordInput } from "../../components/UI.jsx";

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
          "Password reset successful. Redirecting to login...",
      );
      setPassword("");
      setConfirmPassword("");
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Failed to reset password. Please request a new reset link.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Reset password"
      subtitle="Choose a new password for your DevPilot AI account."
      footer={
        <>
          Need a new link?{" "}
          <Link
            to="/forgot-password"
            className="font-medium text-[#4F46E5] transition hover:text-[#4338CA] dark:text-[#818CF8] dark:hover:text-[#A5B4FC]"
          >
            Request reset link
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="password"
            className="mb-1.5 block text-sm font-medium text-ink"
          >
            New password
          </label>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            placeholder="At least 6 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={6}
            required
            disabled={Boolean(success)}
          />
        </div>

        <div>
          <label
            htmlFor="confirmPassword"
            className="mb-1.5 block text-sm font-medium text-ink"
          >
            Confirm new password
          </label>
          <PasswordInput
            id="confirmPassword"
            autoComplete="new-password"
            placeholder="Re-enter your new password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            minLength={6}
            required
            disabled={Boolean(success)}
          />
        </div>

        {error && <Alert variant="error">{error}</Alert>}
        {success && <Alert variant="success">{success}</Alert>}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={loading}
          disabled={Boolean(success)}
          className="w-full"
        >
          {loading ? "Resetting password..." : "Reset password"}
        </Button>
      </form>
    </AuthLayout>
  );
}

export default ResetPassword;
