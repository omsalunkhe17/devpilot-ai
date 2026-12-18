import { useEffect, useMemo, useState } from "react";
import api from "../services/api.js";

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
        <mark className="rounded bg-violet-500/30 px-1 text-white">
          {matched}
        </mark>
        {after}
      </>
    );
  }, [text, snippet]);

  return (
    <p className="whitespace-pre-wrap text-sm leading-6 text-zinc-200">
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

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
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
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Document preview"
    >
      <div
        className="flex h-full w-full flex-col border-l border-zinc-800 bg-zinc-950 text-white shadow-2xl md:max-w-xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-zinc-800 px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wider text-violet-400">
              Document Preview
            </p>
            <h3 className="mt-1 truncate text-base font-semibold text-white">
              {docData?.name || previewTarget.documentName || "Document"}
            </h3>
            {docData && (
              <p className="mt-1 text-xs text-zinc-400">
                {docData.totalPages > 0 && `${docData.totalPages} pages`}
                {docData.totalPages > 0 && docData.fileSize > 0 && " · "}
                {docData.fileSize > 0 && formatBytes(docData.fileSize)}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            Close
          </button>
        </div>

        {/* Citation summary */}
        {(previewTarget.sourceNumber || previewTarget.snippet) && (
          <div className="border-b border-zinc-800 bg-zinc-900/70 px-5 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {previewTarget.sourceNumber && (
                <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 font-semibold text-violet-300">
                  Source {previewTarget.sourceNumber}
                </span>
              )}
              {Number.isInteger(previewTarget.pageNumber) && (
                <span className="rounded-full bg-zinc-800 px-2.5 py-0.5 text-zinc-300">
                  Page {previewTarget.pageNumber}
                </span>
              )}
              {typeof previewTarget.score === "number" && (
                <span className="text-zinc-400">
                  Relevance {Math.round(previewTarget.score * 100)}%
                </span>
              )}
            </div>

            {previewTarget.snippet && (
              <p className="mt-2 line-clamp-3 text-xs leading-5 text-zinc-300">
                “{previewTarget.snippet}”
              </p>
            )}
          </div>
        )}

        {/* Page navigation bar */}
        {!loading && !error && docData && (
          <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-2.5 text-xs text-zinc-400">
            {hasPages ? (
              <>
                <span>
                  Page{" "}
                  <strong className="text-zinc-200">
                    {activePage?.pageNumber}
                  </strong>{" "}
                  of {pages.length} extracted pages
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentPageIndex((prev) => Math.max(0, prev - 1))
                    }
                    disabled={currentPageIndex === 0}
                    className="rounded-md border border-zinc-700 px-2.5 py-1 text-zinc-200 transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentPageIndex((prev) =>
                        Math.min(pages.length - 1, prev + 1),
                      )
                    }
                    disabled={currentPageIndex >= pages.length - 1}
                    className="rounded-md border border-zinc-700 px-2.5 py-1 text-zinc-200 transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Next
                  </button>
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
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading && (
            <p className="text-sm text-zinc-400">Loading document preview...</p>
          )}

          {!loading && error && (
            <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-400">
              {error}
            </div>
          )}

          {!loading && !error && displayedText && (
            <HighlightedText
              text={displayedText}
              snippet={previewTarget.snippet}
            />
          )}

          {!loading && !error && !displayedText && (
            <p className="text-sm text-zinc-400">
              No extracted text available for preview.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export default DocumentPreviewDrawer;
