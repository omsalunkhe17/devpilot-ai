import { useEffect, useState } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";

import { setUser, logout } from "./features/auth/authSlice.js";
import Login from "./features/auth/Login.jsx";
import Register from "./features/auth/Register.jsx";
import ForgotPassword from "./features/auth/ForgotPassword.jsx";
import ResetPassword from "./features/auth/ResetPassword.jsx";
import VerifyEmail from "./features/auth/VerifyEmail.jsx";
import WorkspaceDashboard from "./features/workspaces/WorkspaceDashboard.jsx";
import WorkspacePage from "./features/workspaces/WorkspacePage.jsx";
import UsageDashboard from "./features/usage/UsageDashboard.jsx";
import PrivacyPolicy from "./features/legal/PrivacyPolicy.jsx";
import TermsOfService from "./features/legal/TermsOfService.jsx";
import api from "./services/api.js";
import { BrandLogo, BrandMark } from "./components/BrandLogo.jsx";
import SiteFooter from "./components/SiteFooter.jsx";
import ThemeToggle from "./components/ThemeToggle.jsx";
import {
  IconBarChart,
  IconFolder,
  IconLogOut,
  IconMenu,
  IconSpinner,
  IconX,
} from "./components/Icons.jsx";

function ProtectedLayout() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const user = useSelector((state) => state.auth.user);

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const getMe = async () => {
      try {
        const response = await api.get("/auth/get-me");
        dispatch(setUser(response.data.user));
      } catch {
        dispatch(logout());
      } finally {
        setCheckingAuth(false);
      }
    };

    getMe();
  }, [dispatch]);

  const handleLogout = async () => {
    try {
      await api.post("/auth/logout");
      dispatch(logout());
      navigate("/login", { replace: true });
    } catch (error) {
      console.error(
        "Logout failed:",
        error.response?.data?.message || error.message,
      );
    }
  };

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 text-ink">
        <BrandMark size="lg" />
        <div className="mt-4 flex items-center gap-2 text-sm text-ink-secondary">
          <IconSpinner className="h-4 w-4 text-[#4F46E5] dark:text-[#818CF8]" />
          <span>Checking your session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const initials = (user.username || user.email || "U")
    .trim()
    .charAt(0)
    .toUpperCase();

  const isWorkspacesActive =
    location.pathname === "/" || location.pathname.startsWith("/workspaces/");

  const navLinkClasses = (active) =>
    `inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${
      active
        ? "bg-subtle text-ink"
        : "text-ink-secondary hover:bg-subtle/70 hover:text-ink"
    }`;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          {/* Left: Brand + Primary Nav */}
          <div className="flex items-center gap-6">
            <Link
              to="/"
              className="rounded-lg transition-opacity hover:opacity-90"
            >
              <BrandLogo showBadge />
            </Link>

            <nav
              aria-label="Primary navigation"
              className="hidden items-center gap-1 md:flex"
            >
              <Link to="/" className={navLinkClasses(isWorkspacesActive)}>
                <IconFolder className="h-4 w-4" />
                <span>Workspaces</span>
              </Link>

              <NavLink
                to="/usage"
                className={({ isActive }) => navLinkClasses(isActive)}
              >
                <IconBarChart className="h-4 w-4" />
                <span>Usage</span>
              </NavLink>
            </nav>
          </div>

          {/* Right: Theme toggle + User chip + Logout */}
          <div className="flex items-center gap-2.5">
            <ThemeToggle />

            <div className="hidden h-5 w-px bg-line md:block" />

            <div className="hidden items-center gap-2.5 md:flex">
              <div className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] text-xs font-semibold text-[var(--brand-text)]">
                {initials}
              </div>
              <span className="max-w-[140px] truncate text-sm font-medium text-ink">
                {user.username}
              </span>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="hidden h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink-secondary transition hover:border-line-strong hover:bg-subtle hover:text-ink md:inline-flex"
            >
              <IconLogOut className="h-4 w-4" />
              <span>Logout</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-ink-secondary transition hover:bg-subtle hover:text-ink md:hidden"
            >
              {mobileMenuOpen ? (
                <IconX className="h-[18px] w-[18px]" />
              ) : (
                <IconMenu className="h-[18px] w-[18px]" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile navigation drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-line bg-surface px-4 py-3 animate-dp-fade md:hidden">
            <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
              <Link
                to="/"
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium ${
                  isWorkspacesActive
                    ? "bg-subtle text-ink"
                    : "text-ink-secondary hover:bg-subtle hover:text-ink"
                }`}
              >
                <IconFolder className="h-4 w-4" />
                Workspaces
              </Link>
              <NavLink
                to="/usage"
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium ${
                    isActive
                      ? "bg-subtle text-ink"
                      : "text-ink-secondary hover:bg-subtle hover:text-ink"
                  }`
                }
              >
                <IconBarChart className="h-4 w-4" />
                Usage
              </NavLink>
            </nav>

            <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] text-xs font-semibold text-[var(--brand-text)]">
                  {initials}
                </div>
                <span className="truncate text-sm font-medium text-ink">
                  {user.username}
                </span>
              </div>

              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink-secondary transition hover:bg-subtle hover:text-ink"
              >
                <IconLogOut className="h-3.5 w-3.5" />
                Logout
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>

      <SiteFooter />
    </div>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/verify-email/:token" element={<VerifyEmail />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password/:token" element={<ResetPassword />} />
      <Route path="/privacy-policy" element={<PrivacyPolicy />} />
      <Route path="/terms" element={<TermsOfService />} />

      <Route element={<ProtectedLayout />}>
        <Route path="/" element={<WorkspaceDashboard />} />
        <Route path="/workspaces/:workspaceId" element={<WorkspacePage />} />
        <Route path="/usage" element={<UsageDashboard />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}

export default App;
