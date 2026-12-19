import { Link } from "react-router-dom";
import { BrandLogo } from "./BrandLogo.jsx";
import ThemeToggle from "./ThemeToggle.jsx";

function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="relative flex min-h-screen flex-col bg-canvas text-ink">
      {/* Top minimal bar */}
      <header className="flex h-16 items-center justify-between px-4 sm:px-8">
        <Link to="/login" className="rounded-lg transition-opacity hover:opacity-90">
          <BrandLogo />
        </Link>
        <ThemeToggle />
      </header>

      {/* Main centered card */}
      <main className="flex flex-1 items-center justify-center px-4 pb-12 pt-4">
        <div className="w-full max-w-[440px] animate-dp-slide-up">
          <div className="rounded-2xl border border-line bg-surface p-7 shadow-dp-sm sm:p-8">
            <div className="mb-6">
              <h1 className="text-2xl font-bold tracking-tight text-ink">
                {title}
              </h1>
              {subtitle && (
                <p className="mt-1.5 text-sm leading-5 text-ink-secondary">
                  {subtitle}
                </p>
              )}
            </div>

            {children}
          </div>

          {footer && (
            <div className="mt-6 text-center text-sm text-ink-secondary">
              {footer}
            </div>
          )}

          <p className="mt-6 text-center text-xs text-ink-muted">
            Document intelligence &amp; RAG workspace for engineering teams.
          </p>
        </div>
      </main>
    </div>
  );
}

export default AuthLayout;
