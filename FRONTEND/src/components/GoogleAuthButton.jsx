import { useEffect, useRef, useState } from "react";
import { useDispatch } from "react-redux";
import { useNavigate } from "react-router-dom";
import { GoogleLogin } from "@react-oauth/google";
import api from "../services/api.js";
import { setUser } from "../features/auth/authSlice.js";
import { useTheme } from "../context/ThemeContext.jsx";
import { Alert, Button } from "./UI.jsx";
import { IconSpinner } from "./Icons.jsx";

function GoogleAuthButton({ disabled = false }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { isDark } = useTheme();
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || "";

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [linkingChallenge, setLinkingChallenge] = useState(null);
  const [buttonWidth, setButtonWidth] = useState(368);
  const containerRef = useRef(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const available = Math.floor(el.getBoundingClientRect().width);
      if (available > 0) {
        const clamped = Math.max(200, Math.min(368, available));
        setButtonWidth((prev) => (Math.abs(prev - clamped) >= 4 ? clamped : prev));
      }
    };

    updateWidth();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const submitGoogleCredential = async (credential, confirmLink = false) => {
    if (!credential || inFlightRef.current) return;

    inFlightRef.current = true;
    setLoading(true);
    setError("");

    try {
      await api.post("/auth/google", {
        credential,
        ...(confirmLink ? { confirmLink: true } : {}),
      });

      const userResponse = await api.get("/auth/get-me");
      dispatch(setUser(userResponse.data.user));
      setLinkingChallenge(null);
      navigate("/", { replace: true });
    } catch (err) {
      const responseData = err.response?.data;

      if (err.response?.status === 409 && responseData?.requiresAccountLinking) {
        setLinkingChallenge({
          credential,
          email: responseData.email || "",
          message: responseData.message,
        });
      } else {
        setLinkingChallenge(null);
        setError(
          responseData?.message ||
            "Google authentication failed. Please try again.",
        );
      }
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  if (!googleClientId) {
    return (
      <div className="rounded-xl border border-line bg-subtle/70 px-4 py-3 text-center text-xs leading-5 text-ink-secondary">
        Google sign-in is unavailable: set{" "}
        <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink border border-line">
          VITE_GOOGLE_CLIENT_ID
        </code>{" "}
        in{" "}
        <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink border border-line">
          FRONTEND/.env
        </code>{" "}
        to enable it.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {!linkingChallenge && (
        <div
          ref={containerRef}
          className={`flex w-full justify-center overflow-hidden rounded-lg ${
            disabled || loading ? "pointer-events-none opacity-60" : ""
          }`}
        >
          <GoogleLogin
            key={`${isDark ? "dark" : "light"}-${buttonWidth}`}
            onSuccess={(credentialResponse) => {
              if (!credentialResponse?.credential) {
                setError("Google did not return a valid credential.");
                return;
              }
              submitGoogleCredential(credentialResponse.credential, false);
            }}
            onError={() => {
              setError("Google sign-in was cancelled or failed.");
            }}
            theme={isDark ? "filled_black" : "outline"}
            size="large"
            text="continue_with"
            shape="rectangular"
            width={String(buttonWidth)}
          />
        </div>
      )}

      {loading && (
        <p className="flex items-center justify-center gap-2 text-xs text-ink-secondary">
          <IconSpinner className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#818CF8]" />
          <span>Verifying Google account...</span>
        </p>
      )}

      {linkingChallenge && (
        <Alert variant="warning" className="flex-col items-stretch text-xs">
          <p className="leading-5">{linkingChallenge.message}</p>

          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              loading={loading}
              onClick={() =>
                submitGoogleCredential(linkingChallenge.credential, true)
              }
            >
              {loading ? "Linking..." : "Confirm & Link Google Account"}
            </Button>

            <Button
              size="sm"
              variant="secondary"
              disabled={loading}
              onClick={() => setLinkingChallenge(null)}
            >
              Cancel
            </Button>
          </div>
        </Alert>
      )}

      {error && <Alert variant="error">{error}</Alert>}
    </div>
  );
}

export default GoogleAuthButton;
