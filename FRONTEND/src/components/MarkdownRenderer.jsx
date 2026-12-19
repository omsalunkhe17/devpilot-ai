import { Fragment, useMemo, useState } from "react";
import { IconCheck, IconCopy } from "./Icons.jsx";

/* -------------------------------------------------------------------------- */
/*  Lightweight, XSS-safe token-level syntax highlighter (renders JSX nodes)  */
/* -------------------------------------------------------------------------- */
const KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while",
  "do", "switch", "case", "break", "continue", "try", "catch", "finally",
  "throw", "new", "class", "extends", "import", "export", "from", "default",
  "async", "await", "typeof", "instanceof", "in", "of", "void", "delete",
  "def", "elif", "lambda", "with", "as", "pass", "raise", "yield", "and",
  "or", "not", "is", "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES",
  "UPDATE", "SET", "DELETE", "JOIN", "LEFT", "RIGHT", "INNER", "ON", "GROUP",
  "BY", "ORDER", "LIMIT", "CREATE", "TABLE", "INDEX", "AND", "OR", "NOT",
  "AS", "DISTINCT", "HAVING", "DESC", "ASC", "pub", "fn", "mut", "impl",
  "struct", "enum", "match", "interface", "type", "readonly", "public",
  "private", "protected", "static", "this", "super", "self",
]);

const LITERALS = new Set([
  "true", "false", "null", "undefined", "NaN", "Infinity", "True", "False", "None",
]);

const TOKEN_REGEX =
  /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b(?=\s*\()|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

const tokenizeCode = (code, language = "") => {
  const lang = language.toLowerCase();
  const isPlain = lang === "text" || lang === "txt" || lang === "plain";
  if (isPlain) return [code];

  const nodes = [];
  let lastIndex = 0;
  let match;
  let key = 0;

  TOKEN_REGEX.lastIndex = 0;

  while ((match = TOKEN_REGEX.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index));
    }

    const token = match[0];
    let colorClass = null;

    if (
      token.startsWith("//") ||
      token.startsWith("/*") ||
      (token.startsWith("#") &&
        ["py", "python", "sh", "bash", "zsh", "shell", "yaml", "yml", "env", "sql", ""].includes(lang))
    ) {
      colorClass = "text-slate-400 italic";
    } else if (
      token.startsWith('"') ||
      token.startsWith("'") ||
      token.startsWith("`")
    ) {
      colorClass = "text-emerald-300";
    } else if (/^\d/.test(token)) {
      colorClass = "text-amber-300";
    } else if (LITERALS.has(token)) {
      colorClass = "text-teal-300";
    } else if (KEYWORDS.has(token)) {
      colorClass = "text-indigo-300 font-medium";
    } else if (code[match.index + token.length] === "(" || /^[A-Za-z_][A-Za-z0-9_]*$/.test(token) && code.slice(match.index + token.length).match(/^\s*\(/)) {
      colorClass = "text-sky-300";
    }

    if (colorClass) {
      nodes.push(
        <span key={key++} className={colorClass}>
          {token}
        </span>,
      );
    } else {
      nodes.push(token);
    }

    lastIndex = TOKEN_REGEX.lastIndex;
  }

  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex));
  }

  return nodes;
};

/* ------------------------------- CodeBlock ------------------------------ */
function CodeBlock({ language, code }) {
  const [copied, setCopied] = useState(false);

  const highlighted = useMemo(
    () => tokenizeCode(code, language),
    [code, language],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div
      className="my-3.5 overflow-hidden rounded-xl border border-[var(--code-border)] bg-[var(--code-bg)] text-[var(--code-text)] shadow-dp-xs"
    >
      <div className="flex items-center justify-between border-b border-white/10 bg-[var(--code-header-bg)] px-3.5 py-2">
        <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-slate-300">
          {language || "code"}
        </span>

        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code"
          className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-white/15"
        >
          {copied ? (
            <>
              <IconCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <IconCopy className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <pre className="dp-scroll overflow-x-auto p-4 font-mono text-[12.5px] leading-6">
        <code>{highlighted}</code>
      </pre>
    </div>
  );
}

/* ----------------------------- Inline Parser ---------------------------- */
const isSafeUrl = (raw) => {
  try {
    const parsed = new URL(raw, window.location.origin);
    return (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
};

const INLINE_PATTERN =
  /(`[^`\n]+`|\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[Source\s+(\d+)\]|\[([^\]]+)\]\(([^)\s]+)\))/g;

function renderInline(text, sourcesMap, onSourceClick, keyPrefix = "in") {
  if (!text) return null;

  const elements = [];
  let lastIndex = 0;
  let match;
  let idx = 0;

  INLINE_PATTERN.lastIndex = 0;

  while ((match = INLINE_PATTERN.exec(text)) !== null) {
    if (match.index > lastIndex) {
      elements.push(
        <Fragment key={`${keyPrefix}-t-${idx++}`}>
          {text.slice(lastIndex, match.index)}
        </Fragment>,
      );
    }

    const token = match[0];

    if (token.startsWith("`")) {
      elements.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          className="rounded-md border border-line bg-subtle px-1.5 py-0.5 font-mono text-[0.86em] text-ink"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("***")) {
      elements.push(
        <strong key={`${keyPrefix}-bi-${idx++}`} className="font-semibold italic text-ink">
          {token.slice(3, -3)}
        </strong>,
      );
    } else if (token.startsWith("**")) {
      elements.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("~~")) {
      elements.push(
        <del key={`${keyPrefix}-s-${idx++}`} className="line-through opacity-70">
          {token.slice(2, -2)}
        </del>,
      );
    } else if (token.startsWith("*")) {
      elements.push(
        <em key={`${keyPrefix}-i-${idx++}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (match[2]) {
      const sourceNum = Number(match[2]);
      const matchedSource = sourcesMap?.get(sourceNum);
      if (matchedSource && typeof onSourceClick === "function") {
        elements.push(
          <button
            key={`${keyPrefix}-src-${idx++}`}
            type="button"
            onClick={() => onSourceClick(matchedSource)}
            title={`Preview Source ${sourceNum}${matchedSource.documentName ? `: ${matchedSource.documentName}` : ""}`}
            className="mx-0.5 inline-flex items-center rounded-md border border-[var(--teal-border)] bg-[var(--teal-soft)] px-1.5 py-0.5 align-baseline text-[11px] font-semibold text-[var(--teal-text)] transition hover:opacity-80"
          >
            Source {sourceNum}
          </button>,
        );
      } else {
        elements.push(
          <span
            key={`${keyPrefix}-src-${idx++}`}
            className="mx-0.5 inline-flex items-center rounded-md border border-line bg-subtle px-1.5 py-0.5 align-baseline text-[11px] font-medium text-ink-secondary"
          >
            Source {sourceNum}
          </span>,
        );
      }
    } else if (match[3] && match[4]) {
      const label = match[3];
      const href = match[4];
      if (isSafeUrl(href)) {
        elements.push(
          <a
            key={`${keyPrefix}-a-${idx++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#2563EB] underline decoration-[#2563EB]/30 underline-offset-2 transition hover:decoration-[#2563EB] dark:text-[#60A5FA]"
          >
            {label}
          </a>,
        );
      } else {
        elements.push(
          <Fragment key={`${keyPrefix}-a-${idx++}`}>{label}</Fragment>,
        );
      }
    }

    lastIndex = INLINE_PATTERN.lastIndex;
  }

  if (lastIndex < text.length) {
    elements.push(
      <Fragment key={`${keyPrefix}-end`}>
        {text.slice(lastIndex)}
      </Fragment>,
    );
  }

  return elements;
}

/* ----------------------------- Block Parser ----------------------------- */
const splitTableRow = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());

const isTableSeparator = (line) =>
  /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);

function parseBlocks(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^```([A-Za-z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      blocks.push({ type: "code", language: lang, content: codeLines.join("\n") });
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        content: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", content: quoteLines.join("\n") });
      continue;
    }

    // GFM Table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // Paragraph (collect until next blank line or block starter)
    const paraLines = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^\s*([-*_])\s*(\1\s*){2,}$/.test(lines[i]) &&
      !(
        lines[i].includes("|") &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      )
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "paragraph", content: paraLines.join("\n") });
  }

  return blocks;
}

function MarkdownRenderer({ content, sources = [], onSourceClick, streaming = false }) {
  const sourcesMap = useMemo(() => {
    const map = new Map();
    if (Array.isArray(sources)) {
      for (const s of sources) {
        if (s?.sourceNumber != null) {
          map.set(Number(s.sourceNumber), s);
        }
      }
    }
    return map;
  }, [sources]);

  const blocks = useMemo(() => parseBlocks(content), [content]);

  return (
    <div className="space-y-3 text-[14.5px] leading-[1.7] text-ink">
      {blocks.map((block, index) => {
        const isLast = index === blocks.length - 1;
        const cursor =
          streaming && isLast && block.type === "paragraph" ? (
            <span
              className="ml-1 inline-block h-[1.05em] w-[2px] animate-dp-cursor rounded-full bg-[#4F46E5] align-text-bottom dark:bg-[#818CF8]"
              aria-hidden="true"
            />
          ) : null;

        if (block.type === "code") {
          return (
            <CodeBlock
              key={index}
              language={block.language}
              code={block.content}
            />
          );
        }

        if (block.type === "hr") {
          return <hr key={index} className="my-4 border-line" />;
        }

        if (block.type === "heading") {
          const Tag =
            block.level === 1
              ? "h2"
              : block.level === 2
                ? "h3"
                : "h4";
          const sizes = {
            1: "text-lg font-bold tracking-tight text-ink pt-2",
            2: "text-base font-semibold tracking-tight text-ink pt-1.5",
            3: "text-[15px] font-semibold text-ink pt-1",
            4: "text-sm font-semibold text-ink pt-1",
          };
          return (
            <Tag key={index} className={sizes[block.level]}>
              {renderInline(block.content, sourcesMap, onSourceClick, `h-${index}`)}
            </Tag>
          );
        }

        if (block.type === "blockquote") {
          return (
            <blockquote
              key={index}
              className="rounded-r-lg border-l-2 border-[#0D9488] bg-subtle/60 px-4 py-2.5 text-sm leading-6 text-ink-secondary"
            >
              {renderInline(block.content, sourcesMap, onSourceClick, `q-${index}`)}
            </blockquote>
          );
        }

        if (block.type === "table") {
          return (
            <div
              key={index}
              className="dp-scroll my-3 overflow-x-auto rounded-xl border border-line"
            >
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-line bg-subtle/80 text-xs font-semibold uppercase tracking-wide text-ink-secondary">
                  <tr>
                    {block.headers.map((header, hIdx) => (
                      <th key={hIdx} className="px-3.5 py-2.5 whitespace-nowrap">
                        {renderInline(header, sourcesMap, onSourceClick, `th-${index}-${hIdx}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line bg-surface">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="transition-colors hover:bg-subtle/40">
                      {block.headers.map((_, cIdx) => (
                        <td key={cIdx} className="px-3.5 py-2.5 text-ink">
                          {renderInline(row[cIdx] || "", sourcesMap, onSourceClick, `td-${index}-${rIdx}-${cIdx}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === "ul") {
          return (
            <ul
              key={index}
              className="list-disc space-y-1.5 pl-5 marker:text-ink-muted"
            >
              {block.items.map((item, liIdx) => (
                <li key={liIdx} className="pl-1">
                  {renderInline(item, sourcesMap, onSourceClick, `ul-${index}-${liIdx}`)}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === "ol") {
          return (
            <ol
              key={index}
              className="list-decimal space-y-1.5 pl-5 marker:font-medium marker:text-ink-secondary"
            >
              {block.items.map((item, liIdx) => (
                <li key={liIdx} className="pl-1">
                  {renderInline(item, sourcesMap, onSourceClick, `ol-${index}-${liIdx}`)}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={index} className="whitespace-pre-wrap break-words">
            {renderInline(block.content, sourcesMap, onSourceClick, `p-${index}`)}
            {cursor}
          </p>
        );
      })}

      {streaming &&
        (blocks.length === 0 ||
          blocks[blocks.length - 1].type !== "paragraph") && (
          <span
            className="inline-block h-[1.05em] w-[2px] animate-dp-cursor rounded-full bg-[#4F46E5] align-text-bottom dark:bg-[#818CF8]"
            aria-hidden="true"
          />
        )}
    </div>
  );
}

export default MarkdownRenderer;
