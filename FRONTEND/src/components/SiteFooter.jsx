import { Link } from "react-router-dom";

const CURRENT_YEAR = new Date().getFullYear();

function SiteFooter({ compact = false, className = "" }) {
  if (compact) {
    return (
      <footer
        className={`mt-6 flex flex-col items-center gap-2 text-center text-xs text-ink-muted ${className}`}
      >
        <p>Document intelligence &amp; RAG workspace for engineering teams.</p>
        <nav
          aria-label="Legal links"
          className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1"
        >
          <Link
            to="/privacy-policy"
            className="transition-colors hover:text-ink"
          >
            Privacy Policy
          </Link>
          <span aria-hidden="true" className="text-line-strong">
            ·
          </span>
          <Link to="/terms" className="transition-colors hover:text-ink">
            Terms of Service
          </Link>
        </nav>
      </footer>
    );
  }

  return (
    <footer
      className={`border-t border-line bg-surface/60 text-ink-secondary ${className}`}
    >
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-5 text-xs sm:flex-row sm:px-6 lg:px-8">
        <p className="text-ink-muted">
          &copy; {CURRENT_YEAR} DevPilot AI. All rights reserved.
        </p>

        <nav
          aria-label="Footer navigation"
          className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2"
        >
          <Link
            to="/privacy-policy"
            className="font-medium text-ink-secondary transition-colors hover:text-ink"
          >
            Privacy Policy
          </Link>
          <Link
            to="/terms"
            className="font-medium text-ink-secondary transition-colors hover:text-ink"
          >
            Terms of Service
          </Link>
        </nav>
      </div>
    </footer>
  );
}

export default SiteFooter;
