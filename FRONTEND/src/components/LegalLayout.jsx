import { useEffect } from "react";
import { Link, NavLink } from "react-router-dom";
import { useSelector } from "react-redux";
import { BrandLogo } from "./BrandLogo.jsx";
import ThemeToggle from "./ThemeToggle.jsx";
import SiteFooter from "./SiteFooter.jsx";
import { IconArrowLeft } from "./Icons.jsx";

function LegalLayout({
  title,
  subtitle,
  lastUpdated,
  sections = [],
  children,
}) {
  const user = useSelector((state) => state.auth.user);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [title]);

  const navLinkClasses = (isActive) =>
    `inline-flex items-center rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${
      isActive
        ? "bg-subtle text-ink"
        : "text-ink-secondary hover:bg-subtle/70 hover:text-ink"
    }`;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Link
              to={user ? "/" : "/login"}
              className="rounded-lg transition-opacity hover:opacity-90"
            >
              <BrandLogo />
            </Link>

            <nav
              aria-label="Legal navigation"
              className="hidden items-center gap-1 sm:flex"
            >
              <NavLink
                to="/privacy-policy"
                className={({ isActive }) => navLinkClasses(isActive)}
              >
                Privacy Policy
              </NavLink>
              <NavLink
                to="/terms"
                className={({ isActive }) => navLinkClasses(isActive)}
              >
                Terms of Service
              </NavLink>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            <ThemeToggle />

            <Link
              to={user ? "/" : "/login"}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink-secondary transition hover:border-line-strong hover:bg-subtle hover:text-ink"
            >
              <IconArrowLeft className="h-4 w-4" />
              <span>{user ? "Back to app" : "Sign in"}</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        {/* Mobile switcher */}
        <nav
          aria-label="Legal page switcher"
          className="mb-6 flex gap-2 sm:hidden"
        >
          <NavLink
            to="/privacy-policy"
            className={({ isActive }) =>
              `flex-1 rounded-lg border px-3 py-2 text-center text-xs font-medium transition ${
                isActive
                  ? "border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)]"
                  : "border-line bg-surface text-ink-secondary hover:bg-subtle"
              }`
            }
          >
            Privacy Policy
          </NavLink>
          <NavLink
            to="/terms"
            className={({ isActive }) =>
              `flex-1 rounded-lg border px-3 py-2 text-center text-xs font-medium transition ${
                isActive
                  ? "border-[var(--brand-border)] bg-[var(--brand-soft)] text-[var(--brand-text)]"
                  : "border-line bg-surface text-ink-secondary hover:bg-subtle"
              }`
            }
          >
            Terms of Service
          </NavLink>
        </nav>

        {/* Page title banner */}
        <div className="mb-8 border-b border-line pb-8">
          <span className="inline-flex items-center rounded-full border border-[var(--brand-border)] bg-[var(--brand-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--brand-text)]">
            Legal Documentation
          </span>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-ink sm:text-4xl">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-3 max-w-3xl text-sm leading-6 text-ink-secondary sm:text-base">
              {subtitle}
            </p>
          )}
          <p className="mt-4 text-xs font-medium text-ink-muted">
            Last updated: <span className="text-ink-secondary">{lastUpdated}</span>
          </p>
        </div>

        {/* Content layout with optional sticky TOC */}
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-12">
          {sections.length > 0 && (
            <aside className="lg:sticky lg:top-24 lg:self-start">
              <div className="rounded-xl border border-line bg-surface p-4 shadow-dp-xs">
                <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  On this page
                </p>
                <nav aria-label="Table of contents" className="flex flex-col gap-1">
                  {sections.map((section) => (
                    <a
                      key={section.id}
                      href={`#${section.id}`}
                      className="rounded-md px-2 py-1.5 text-xs leading-5 text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
                    >
                      {section.title}
                    </a>
                  ))}
                </nav>
              </div>
            </aside>
          )}

          <article className="min-w-0 rounded-2xl border border-line bg-surface p-6 shadow-dp-xs sm:p-8 lg:p-10">
            <div className="space-y-9 text-sm leading-7 text-ink-secondary">
              {children}
            </div>
          </article>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}

export function LegalSection({ id, number, title, children }) {
  return (
    <section id={id} className="scroll-mt-24 space-y-3">
      <h2 className="text-lg font-semibold tracking-tight text-ink sm:text-xl">
        <span className="mr-2 text-[#4F46E5] dark:text-[#818CF8]">
          {number}.
        </span>
        {title}
      </h2>
      <div className="space-y-3 text-sm leading-7 text-ink-secondary">
        {children}
      </div>
    </section>
  );
}

export function LegalList({ items }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5 marker:text-ink-muted">
      {items.map((item, index) => (
        <li key={index} className="pl-1">
          {item}
        </li>
      ))}
    </ul>
  );
}

export function PlaceholderNotice({ label, note }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-xs font-medium text-amber-800 dark:text-amber-300">
      <span>{label}</span>
      {note && <span className="font-sans font-normal opacity-90">({note})</span>}
    </span>
  );
}

export default LegalLayout;
