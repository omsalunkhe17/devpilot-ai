import { useEffect, useMemo, useState } from "react";
import api from "../services/api.js";
import { Alert, Badge, Button, Skeleton } from "./UI.jsx";
import {
  IconChevronLeft,
  IconChevronRight,
  IconFileText,
  IconX,
} from "./Icons.jsx";

const formatBytes = (bytes = 0) => {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

function HighlightedText({ text, snippet }) {
  const rendered = useMemo(() => {
    if (!text) return null;
    const cleanSnippet = String(snippet || "")
      .replace(/\.\.\.$/, "")
      .trim()
      .slice(0, 80);

    if (cleanSnippet.length < 18) {
      return text;
    }

    const lowerText = text.toLowerCase();
    const lowerProbe = cleanSnippet.toLowerCase();
    const matchIndex = lowerText.indexOf(lowerProbe);

    if (matchIndex === -1) {
      return text;
    }

    const before = text.slice(0, matchIndex);
    const matched = text.slice(matchIndex, matchIndex + cleanSnippet.length);
    const after = text.slice(matchIndex + cleanSnippet.length);

    return (
      <>
        {before}
        <mark className="rounded bg-[var(--teal-soft)] px-1 py-0.5 text-ink ring-1 ring-[var(--teal-border)]">
          {matched}
        </mark>
        {after}
      </>
    );
  }, [text, snippet]);

  return (
    <p className="whitespace-pre-wrap text-[14px] leading-[1.75] text-ink">
      {rendered}
    </p>
  );
}

function DocumentPreviewDrawer({ previewTarget, onClose }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [docData, setDocData] = useState(null);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);

  const documentId = previewTarget?.documentId;
  const targetPageNumber = previewTarget?.pageNumber ?? null;

  useEffect(() => {
    if (!documentId) return;

    let cancelled = false;

    const loadPreview = async () => {
      try {
        setLoading(true);
        setError("");
        setDocData(null);

        const response = await api.get(`/documents/${documentId}/preview`);

        if (cancelled) return;

        const loaded = response.data.document;
        setDocData(loaded);

        if (loaded.pages?.length > 0) {
          if (Number.isInteger(targetPageNumber)) {
            const idx = loaded.pages.findIndex(
              (page) => page.pageNumber === targetPageNumber,
            );
            setCurrentPageIndex(idx >= 0 ? idx : 0);
          } else {
            setCurrentPageIndex(0);
          }
        }
      } catch (err) {
        if (cancelled) return;
        setError(
          err.response?.data?.message ||
            "Document preview is unavailable. The document may have been deleted.",
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadPreview();

    return () => {
      cancelled = true;
    };
  }, [documentId, targetPageNumber]);

  useEffect(() => {
    if (!previewTarget) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [previewTarget, onClose]);

  if (!previewTarget) {
    return null;
  }

  const pages = docData?.pages || [];
  const hasPages = pages.length > 0;
  const activePage = hasPages ? pages[currentPageIndex] : null;
  const displayedText = hasPages
    ? activePage?.text || ""
    : docData?.extractedText || previewTarget.snippet || "";

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[2px] animate-dp-fade"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Document preview"
    >
      <div
        className="flex h-full w-full flex-col border-l border-line bg-elevated text-ink shadow-dp-lg animate-dp-drawer-right md:max-w-xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-subtle text-ink-secondary">
              <IconFileText className="h-4 w-4" />
            </div>

            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Document Preview
              </p>
              <h3 className="mt-0.5 truncate text-base font-semibold text-ink">
                {docData?.name || previewTarget.documentName || "Document"}
              </h3>
              {docData && (
                <p className="mt-0.5 text-xs text-ink-secondary">
                  {docData.totalPages > 0 && `${docData.totalPages} pages`}
                  {docData.totalPages > 0 && docData.fileSize > 0 && " · "}
                  {docData.fileSize > 0 && formatBytes(docData.fileSize)}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close document preview"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink-secondary transition hover:bg-subtle hover:text-ink"
          >
            <IconX className="h-4 w-4" />
          </button>
        </div>

        {/* Citation summary */}
        {(previewTarget.sourceNumber || previewTarget.snippet) && (
          <div className="border-b border-line bg-subtle/50 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              {previewTarget.sourceNumber && (
                <Badge variant="teal">
                  Source {previewTarget.sourceNumber}
                </Badge>
              )}
              {Number.isInteger(previewTarget.pageNumber) && (
                <Badge variant="neutral">Page {previewTarget.pageNumber}</Badge>
              )}
              {typeof previewTarget.score === "number" && (
                <span className="text-xs font-medium text-ink-secondary">
                  {Math.round(previewTarget.score * 100)}% relevance
                </span>
              )}
            </div>

            {previewTarget.snippet && (
              <p className="mt-2.5 line-clamp-3 rounded-lg border border-line bg-surface px-3 py-2 text-xs leading-5 text-ink-secondary">
                “{previewTarget.snippet}”
              </p>
            )}
          </div>
        )}

        {/* Page navigation bar */}
        {!loading && !error && docData && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-2.5 text-xs text-ink-secondary">
            {hasPages ? (
              <>
                <span>
                  Page{" "}
                  <strong className="font-semibold text-ink">
                    {activePage?.pageNumber}
                  </strong>{" "}
                  of {pages.length} extracted pages
                </span>

                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() =>
                      setCurrentPageIndex((prev) => Math.max(0, prev - 1))
                    }
                    disabled={currentPageIndex === 0}
                  >
                    <IconChevronLeft className="h-3.5 w-3.5" />
                    <span>Prev</span>
                  </Button>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() =>
                      setCurrentPageIndex((prev) =>
                        Math.min(pages.length - 1, prev + 1),
                      )
                    }
                    disabled={currentPageIndex >= pages.length - 1}
                  >
                    <span>Next</span>
                    <IconChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </>
            ) : (
              <span>
                Extracted text preview (page-level metadata unavailable for this
                older upload)
              </span>
            )}
          </div>
        )}

        {/* Body */}
        <div className="dp-scroll flex-1 overflow-y-auto px-5 py-5">
          {loading && (
            <div className="space-y-3">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="mt-4 h-4 w-full" />
              <Skeleton className="h-4 w-9/12" />
              <Skeleton className="h-4 w-10/12" />
            </div>
          )}

          {!loading && error && <Alert variant="error">{error}</Alert>}

          {!loading && !error && displayedText && (
            <div className="rounded-xl border border-line bg-surface p-5">
              <HighlightedText
                text={displayedText}
                snippet={previewTarget.snippet}
              />
            </div>
          )}

          {!loading && !error && !displayedText && (
            <p className="py-8 text-center text-sm text-ink-secondary">
              No extracted text available for preview.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export default DocumentPreviewDrawer;
