import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import api from "../../services/api.js";
import CreateWorkspace from "./CreateWorkspace.jsx";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Modal,
  RenameDialog,
  Skeleton,
  inputBaseClasses,
} from "../../components/UI.jsx";
import {
  IconArrowRight,
  IconArrowUpRight,
  IconCalendar,
  IconFileText,
  IconFolder,
  IconMessageSquare,
  IconMoreVertical,
  IconPencil,
  IconPlus,
  IconSearch,
  IconSparkles,
  IconTrash,
} from "../../components/Icons.jsx";

const MONOGRAM_STYLES = [
  "bg-[var(--brand-soft)] text-[var(--brand-text)] border-[var(--brand-border)]",
  "bg-[var(--blue-soft)] text-[var(--blue-text)] border-[var(--blue-border)]",
  "bg-[var(--teal-soft)] text-[var(--teal-text)] border-[var(--teal-border)]",
  "bg-subtle text-ink border-line",
];

function WorkspaceDashboard() {
  const [workspaces, setWorkspaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  // Card action menu & modal states
  const [openMenuId, setOpenMenuId] = useState(null);
  const [workspacePendingRename, setWorkspacePendingRename] = useState(null);
  const [renamingWorkspace, setRenamingWorkspace] = useState(false);
  const [workspacePendingDelete, setWorkspacePendingDelete] = useState(null);
  const [deletingWorkspace, setDeletingWorkspace] = useState(false);
  const deletingRef = useRef(false);

  const fetchWorkspaces = useCallback(async () => {
    try {
      setError("");
      const response = await api.get("/workspaces");
      setWorkspaces(response.data.workspaces || []);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load workspaces");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchWorkspaces();
  }, [fetchWorkspaces]);

  // Close card dropdown on outside click or Escape
  useEffect(() => {
    if (!openMenuId) return;

    const handleClickOutside = (event) => {
      if (!event.target.closest?.("[data-workspace-menu]")) {
        setOpenMenuId(null);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setOpenMenuId(null);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenuId]);

  const handleWorkspaceCreated = (workspace) => {
    setWorkspaces((previous) => [workspace, ...previous]);
    setCreateOpen(false);
    setActionError("");
    setActionSuccess(`Workspace "${workspace.name}" created.`);
  };

  const handleRenameSubmit = async (newName) => {
    if (!workspacePendingRename || renamingWorkspace) return;

    if (newName === workspacePendingRename.name) {
      setWorkspacePendingRename(null);
      return;
    }

    setRenamingWorkspace(true);
    setActionError("");
    setActionSuccess("");

    try {
      const response = await api.patch(
        `/workspaces/${workspacePendingRename._id}`,
        { name: newName },
      );
      const updated = response.data.workspace;

      setWorkspaces((previous) =>
        previous.map((ws) => (ws._id === updated._id ? updated : ws)),
      );
      setWorkspacePendingRename(null);
      setActionSuccess(`Workspace renamed to "${updated.name}".`);
    } catch (err) {
      setActionError(
        err.response?.data?.message ||
          "Failed to rename workspace. Please try again.",
      );
      setWorkspacePendingRename(null);
    } finally {
      setRenamingWorkspace(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!workspacePendingDelete || deletingRef.current) return;

    const target = workspacePendingDelete;
    deletingRef.current = true;
    setDeletingWorkspace(true);
    setActionError("");
    setActionSuccess("");

    try {
      await api.delete(`/workspaces/${target._id}`);

      try {
        localStorage.removeItem(`devpilot-active-chat-${target._id}`);
      } catch {
        // Ignore storage errors
      }

      setWorkspaces((previous) =>
        previous.filter((ws) => ws._id !== target._id),
      );
      setWorkspacePendingDelete(null);
      setActionSuccess(`Workspace "${target.name}" deleted permanently.`);
    } catch (err) {
      setActionError(
        err.response?.data?.message ||
          "Failed to delete workspace. Please try again.",
      );
      setWorkspacePendingDelete(null);
      // Refresh list so any partial isDeleting state is reflected accurately
      await fetchWorkspaces();
    } finally {
      deletingRef.current = false;
      setDeletingWorkspace(false);
    }
  };

  const filteredWorkspaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return workspaces;
    return workspaces.filter(
      (ws) =>
        ws.name?.toLowerCase().includes(q) ||
        ws.description?.toLowerCase().includes(q),
    );
  }, [workspaces, searchQuery]);

  return (
    <div className="space-y-8 animate-dp-fade">
      {/* Page Header */}
      <section className="flex flex-col gap-5 border-b border-line pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-ink-secondary">
            Developer Hub
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            Workspaces
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-6 text-ink-secondary">
            Organize your project PDFs into dedicated workspaces and get
            grounded answers with inline source citations.
          </p>
        </div>

        <Button
          variant="primary"
          size="lg"
          onClick={() => setCreateOpen(true)}
          className="self-start sm:self-auto"
        >
          <IconPlus className="h-4 w-4" />
          <span>New workspace</span>
        </Button>
      </section>

      {/* Action Feedback */}
      {(actionError || actionSuccess) && (
        <div className="space-y-2.5">
          {actionError && (
            <Alert variant="error" onDismiss={() => setActionError("")}>
              {actionError}
            </Alert>
          )}
          {actionSuccess && (
            <Alert variant="success" onDismiss={() => setActionSuccess("")}>
              {actionSuccess}
            </Alert>
          )}
        </div>
      )}

      {/* Toolbar: Search + Count */}
      {!loading && !error && workspaces.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter workspaces..."
              aria-label="Filter workspaces"
              className={`${inputBaseClasses} py-2 pl-9`}
            />
          </div>

          <Badge variant="neutral">
            {filteredWorkspaces.length}{" "}
            {filteredWorkspaces.length === 1 ? "workspace" : "workspaces"}
          </Badge>
        </div>
      )}

      {/* Loading skeletons */}
      {loading && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="rounded-2xl border border-line bg-surface p-5"
            >
              <div className="flex items-start justify-between">
                <Skeleton className="h-10 w-10 rounded-xl" />
                <Skeleton className="h-4 w-4 rounded" />
              </div>
              <Skeleton className="mt-5 h-5 w-2/3" />
              <Skeleton className="mt-2.5 h-4 w-full" />
              <Skeleton className="mt-1.5 h-4 w-4/5" />
              <div className="mt-5 border-t border-line pt-4">
                <Skeleton className="h-4 w-28" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Error */}
      {!loading && error && (
        <Alert variant="error">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => fetchWorkspaces()}
            >
              Try again
            </Button>
          </div>
        </Alert>
      )}

      {/* Empty State with quick onboarding guide */}
      {!loading && !error && workspaces.length === 0 && (
        <div className="space-y-6">
          <EmptyState
            icon={
              <IconFolder className="h-6 w-6 text-[#4F46E5] dark:text-[#818CF8]" />
            }
            title="Create your first workspace"
            description="A workspace keeps your project PDFs, indexed vectors, and AI chat history neatly organized in one place."
            action={
              <Button
                variant="primary"
                size="lg"
                onClick={() => setCreateOpen(true)}
              >
                <IconPlus className="h-4 w-4" />
                <span>Create workspace</span>
              </Button>
            }
          />

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-line bg-surface p-5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--brand-soft)] text-[var(--brand-text)]">
                <IconFolder className="h-4 w-4" />
              </div>
              <h3 className="mt-3.5 text-sm font-semibold text-ink">
                1. Create a workspace
              </h3>
              <p className="mt-1 text-xs leading-5 text-ink-secondary">
                Group documentation by repository, product area, or engineering
                spec.
              </p>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--blue-soft)] text-[var(--blue-text)]">
                <IconFileText className="h-4 w-4" />
              </div>
              <h3 className="mt-3.5 text-sm font-semibold text-ink">
                2. Upload PDF documents
              </h3>
              <p className="mt-1 text-xs leading-5 text-ink-secondary">
                Drop up to 5 PDFs at once. DevPilot AI extracts text and indexes
                vectors automatically.
              </p>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--teal-soft)] text-[var(--teal-text)]">
                <IconMessageSquare className="h-4 w-4" />
              </div>
              <h3 className="mt-3.5 text-sm font-semibold text-ink">
                3. Chat with verified citations
              </h3>
              <p className="mt-1 text-xs leading-5 text-ink-secondary">
                Ask questions in natural language and click any source pill to
                preview the exact page.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Search empty result */}
      {!loading &&
        !error &&
        workspaces.length > 0 &&
        filteredWorkspaces.length === 0 && (
          <EmptyState
            icon={<IconSearch className="h-5 w-5" />}
            title="No matching workspaces"
            description={`No workspaces matched "${searchQuery}". Try a different keyword.`}
            action={
              <Button variant="secondary" onClick={() => setSearchQuery("")}>
                Clear filter
              </Button>
            }
          />
        )}

      {/* Workspace Cards Grid */}
      {!loading && !error && filteredWorkspaces.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredWorkspaces.map((workspace, idx) => {
            const monogramStyle = MONOGRAM_STYLES[idx % MONOGRAM_STYLES.length];
            const isMenuOpen = openMenuId === workspace._id;
            const createdDate = workspace.createdAt
              ? new Date(workspace.createdAt).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })
              : null;

            return (
              <div
                key={workspace._id}
                className="group relative flex flex-col rounded-2xl border border-line bg-surface shadow-dp-xs transition-all duration-150 hover:border-line-strong hover:shadow-dp-md"
              >
                {/* Three-dot action menu (kept outside <Link> for valid semantics) */}
                <div
                  data-workspace-menu
                  className="absolute right-3.5 top-3.5 z-10"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setOpenMenuId((prev) =>
                        prev === workspace._id ? null : workspace._id,
                      )
                    }
                    aria-label={`Actions for ${workspace.name}`}
                    aria-haspopup="menu"
                    aria-expanded={isMenuOpen}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition hover:bg-subtle hover:text-ink"
                  >
                    <IconMoreVertical className="h-4 w-4" />
                  </button>

                  {isMenuOpen && (
                    <div
                      role="menu"
                      aria-label={`${workspace.name} actions`}
                      className="absolute right-0 mt-1 w-48 rounded-xl border border-line bg-elevated p-1.5 shadow-dp-lg animate-dp-modal"
                    >
                      <Link
                        to={`/workspaces/${workspace._id}`}
                        role="menuitem"
                        onClick={() => setOpenMenuId(null)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-subtle"
                      >
                        <IconArrowUpRight className="h-3.5 w-3.5 text-ink-secondary" />
                        <span>Open workspace</span>
                      </Link>

                      <button
                        type="button"
                        role="menuitem"
                        disabled={Boolean(workspace.isDeleting)}
                        onClick={() => {
                          setOpenMenuId(null);
                          setWorkspacePendingRename(workspace);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <IconPencil className="h-3.5 w-3.5 text-ink-secondary" />
                        <span>Rename</span>
                      </button>

                      <div className="my-1 h-px bg-line" />

                      <button
                        type="button"
                        role="menuitem"
                        disabled={deletingWorkspace}
                        onClick={() => {
                          setOpenMenuId(null);
                          setWorkspacePendingDelete(workspace);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#DC2626] transition hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-500/15"
                      >
                        <IconTrash className="h-3.5 w-3.5" />
                        <span>
                          {workspace.isDeleting
                            ? "Retry delete"
                            : "Delete workspace"}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Main clickable card surface */}
                <Link
                  to={`/workspaces/${workspace._id}`}
                  className="flex flex-1 flex-col rounded-2xl p-5"
                >
                  <div className="flex items-start justify-between gap-3 pr-9">
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-sm font-bold ${monogramStyle}`}
                    >
                      {workspace.name.charAt(0).toUpperCase()}
                    </div>

                    {workspace.isDeleting && (
                      <Badge variant="warning" dot>
                        Deletion incomplete
                      </Badge>
                    )}
                  </div>

                  <h3 className="mt-4 truncate text-base font-semibold text-ink">
                    {workspace.name}
                  </h3>

                  <p className="mt-1.5 line-clamp-2 min-h-[2.5rem] text-sm leading-5 text-ink-secondary">
                    {workspace.description || "No description provided."}
                  </p>

                  <div className="mt-5 flex items-center justify-between border-t border-line pt-3.5 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-ink-muted">
                      {createdDate ? (
                        <>
                          <IconCalendar className="h-3.5 w-3.5" />
                          <span>{createdDate}</span>
                        </>
                      ) : (
                        <>
                          <IconSparkles className="h-3.5 w-3.5" />
                          <span>Knowledge workspace</span>
                        </>
                      )}
                    </span>

                    <span className="inline-flex items-center gap-1 font-medium text-[#4F46E5] transition-colors group-hover:text-[#4338CA] dark:text-[#818CF8]">
                      Open
                      <IconArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </Link>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Workspace Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create a new workspace"
        description="Set up a dedicated space for your project documentation and AI conversations."
        maxWidth="max-w-lg"
      >
        <CreateWorkspace
          compact
          onWorkspaceCreated={handleWorkspaceCreated}
          onCancel={() => setCreateOpen(false)}
        />
      </Modal>

      {/* Rename Workspace Modal */}
      <RenameDialog
        open={Boolean(workspacePendingRename)}
        onClose={() => setWorkspacePendingRename(null)}
        onSubmit={handleRenameSubmit}
        initialValue={workspacePendingRename?.name || ""}
        title="Rename workspace"
        label="Workspace name"
        placeholder="e.g. API Architecture Docs"
        emptyError="Workspace name cannot be empty."
        submitLabel="Save name"
        maxLength={100}
        loading={renamingWorkspace}
      />

      {/* Delete Workspace Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(workspacePendingDelete)}
        onClose={() => setWorkspacePendingDelete(null)}
        onConfirm={handleConfirmDelete}
        loading={deletingWorkspace}
        title={
          workspacePendingDelete?.isDeleting
            ? "Retry workspace deletion?"
            : "Delete workspace?"
        }
        description={
          workspacePendingDelete
            ? `Permanently delete "${workspacePendingDelete.name}"? This will remove all uploaded documents, indexed Pinecone vectors, and chat conversations in this workspace. Historical token usage records are retained as "Deleted workspace". This action cannot be undone.`
            : ""
        }
        confirmLabel={
          deletingWorkspace
            ? "Deleting..."
            : workspacePendingDelete?.isDeleting
              ? "Retry delete"
              : "Delete workspace"
        }
      />
    </div>
  );
}

export default WorkspaceDashboard;
