export function BrandMark({ size = "md" }) {
  const dims =
    size === "sm"
      ? "h-7 w-7 rounded-lg"
      : size === "lg"
        ? "h-10 w-10 rounded-xl"
        : "h-8 w-8 rounded-lg";

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-[#4F46E5] text-white shadow-dp-xs ${dims}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 32 32"
        className={size === "lg" ? "h-6 w-6" : "h-5 w-5"}
        fill="none"
      >
        <path
          d="M9 10.5C9 9.67 9.67 9 10.5 9H16.5C20.09 9 23 11.91 23 15.5C23 19.09 20.09 22 16.5 22H13.5"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <path
          d="M9 22.5V14.5"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <circle cx="16.2" cy="15.5" r="2.7" fill="#2DD4BF" />
      </svg>
    </span>
  );
}

export function BrandLogo({ size = "md", showBadge = false }) {
  const textClass =
    size === "lg"
      ? "text-xl font-bold tracking-tight"
      : size === "sm"
        ? "text-base font-semibold tracking-tight"
        : "text-[17px] font-semibold tracking-tight";

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <BrandMark size={size} />
      <span className={`${textClass} text-ink`}>
        DevPilot{" "}
        <span className="font-semibold text-[#4F46E5] dark:text-[#818CF8]">
          AI
        </span>
      </span>
      {showBadge && (
        <span className="hidden rounded-full border border-line bg-subtle px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-ink-secondary sm:inline-flex">
          RAG
        </span>
      )}
    </span>
  );
}
