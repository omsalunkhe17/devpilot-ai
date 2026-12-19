import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import api from "../../services/api.js";
import { streamAskQuestion } from "../../services/chatStream.js";
import DocumentPreviewDrawer from "../../components/DocumentPreviewDrawer.jsx";
import MarkdownRenderer from "../../components/MarkdownRenderer.jsx";
import { BrandMark } from "../../components/BrandLogo.jsx";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  RenameDialog,
  Skeleton,
} from "../../components/UI.jsx";
import {
  IconArrowLeft,
  IconArrowRight,
  IconBookOpen,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconDownload,
  IconEye,
  IconFileText,
  IconMessageSquare,
  IconMoreVertical,
  IconPaperclip,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconSend,
  IconSidebar,
  IconSparkles,
  IconSpinner,
  IconStop,
  IconTrash,
  IconUpload,
  IconX,
} from "../../components/Icons.jsx";

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const MAX_BULK_FILES = 5;

const formatFileSize = (bytes = 0) => {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const getStageBadge = (document) => {
  const stage =
    document.processingStage || document.embeddingStatus || "queued";

  switch (stage) {
    case "completed":
      return {
        label: "Indexed",
        variant: "success",
        barColor: "bg-[#16A34A]",
        isActive: false,
      };
    case "indexing":
      return {
        label: "Indexing vectors...",
        variant: "indigo",
        barColor: "bg-[#4F46E5] dark:bg-[#818CF8]",
        isActive: true,
      };
    case "processing":
      return {
        label: "Processing embeddings...",
        variant: "blue",
        barColor: "bg-[#2563EB] dark:bg-[#60A5FA]",
        isActive: true,
      };
    case "failed":
      return {
        label: "Failed",
        variant: "error",
        barColor: "bg-[#DC2626]",
        isActive: false,
      };
    case "queued":
    case "pending":
    default:
      return {
        label: "Queued",
        variant: "warning",
        barColor: "bg-[#D97706] dark:bg-amber-400",
        isActive: true,
      };
  }
};

function CopyMessageButton({ text }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text || "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label="Copy answer"
      title="Copy answer"
      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-muted transition hover:bg-subtle hover:text-ink"
    >
      {copied ? (
        <>
          <IconCheck className="h-3.5 w-3.5 text-[#16A34A] dark:text-emerald-400" />
          <span className="text-[#16A34A] dark:text-emerald-400">Copied</span>
        </>
      ) : (
        <>
          <IconCopy className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Copy</span>
        </>
      )}
    </button>
  );
}

function WorkspacePage() {
  const { workspaceId } = useParams();
  const navigate = useNavigate();

  // Active workspace view tab ("chat" | "documents")
  const [activeTab, setActiveTab] = useState("chat");
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [documents, setDocuments] = useState([]);
  const [documentsLoading, setDocumentsLoading] = useState(true);
  const [documentsError, setDocumentsError] = useState("");

  const [selectedFiles, setSelectedFiles] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadSuccess, setUploadSuccess] = useState("");
  const [bulkUploadFailures, setBulkUploadFailures] = useState([]);

  const [retryingIds, setRetryingIds] = useState({});
  const [retryError, setRetryError] = useState("");
  const [retrySuccess, setRetrySuccess] = useState("");
  const retryingRef = useRef(new Set());

  const [deletingIds, setDeletingIds] = useState({});
  const [deleteError, setDeleteError] = useState("");
  const [deleteSuccess, setDeleteSuccess] = useState("");

  // Modal targets (replacing window.confirm / window.prompt)
  const [docPendingDelete, setDocPendingDelete] = useState(null);
  const [chatPendingRename, setChatPendingRename] = useState(null);
  const [chatPendingDelete, setChatPendingDelete] = useState(null);

  // Workspace rename / delete menu & modals
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [workspaceActionError, setWorkspaceActionError] = useState("");
  const [workspaceRenameOpen, setWorkspaceRenameOpen] = useState(false);
  const [workspaceRenaming, setWorkspaceRenaming] = useState(false);
  const [workspaceDeleteOpen, setWorkspaceDeleteOpen] = useState(false);
  const [workspaceDeleting, setWorkspaceDeleting] = useState(false);
  const workspaceDeletingRef = useRef(false);
  const workspaceMenuRef = useRef(null);

  // Polling refs for adaptive non-overlapping document refresh
  const pollingInFlightRef = useRef(false);
  const pollAttemptRef = useRef(0);
  const fileInputRef = useRef(null);

  // Document preview drawer
  const [previewTarget, setPreviewTarget] = useState(null);

  // AI Chat state
  const [chatQuestion, setChatQuestion] = useState("");
  const [chatMessages, setChatMessages] = useState([]);
  const [chatSending, setChatSending] = useState(false);
  const [streamingStatus, setStreamingStatus] = useState("");
  const [chatError, setChatError] = useState("");

  // Suggested questions
  const [workspaceSuggestions, setWorkspaceSuggestions] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false);

  // Multi-chat state
  const [activeChatId, setActiveChatId] = useState(null);
  const [workspaceChats, setWorkspaceChats] = useState([]);
  const [chatsLoading, setChatsLoading] = useState(true);
  const [chatsError, setChatsError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyCursor, setHistoryCursor] = useState(null);

  // Rename / Delete / Export chat state
  const [renamingChatId, setRenamingChatId] = useState(null);
  const [deletingChatId, setDeletingChatId] = useState(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState("");
  const exportMenuRef = useRef(null);

  // Streaming & scroll isolation refs
  const streamAbortRef = useRef(null);
  const activeViewKeyRef = useRef("new");
  const messagesScrollRef = useRef(null);
  const textareaRef = useRef(null);
  const isNearBottomRef = useRef(true);

  useEffect(() => {
    activeViewKeyRef.current = activeChatId || "new";
  }, [activeChatId]);

  // Close workspace menu on outside click or Escape
  useEffect(() => {
    if (!workspaceMenuOpen) return;

    const handleClickOutside = (event) => {
      if (
        workspaceMenuRef.current &&
        !workspaceMenuRef.current.contains(event.target)
      ) {
        setWorkspaceMenuOpen(false);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setWorkspaceMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [workspaceMenuOpen]);

  const handleRenameWorkspace = async (newName) => {
    if (!workspace || workspaceRenaming || newName === workspace.name) {
      setWorkspaceRenameOpen(false);
      return;
    }

    setWorkspaceRenaming(true);
    setWorkspaceActionError("");

    try {
      const response = await api.patch(`/workspaces/${workspaceId}`, {
        name: newName,
      });
      setWorkspace(response.data.workspace);
      setWorkspaceRenameOpen(false);
    } catch (err) {
      setWorkspaceActionError(
        err.response?.data?.message ||
          "Failed to rename workspace. Please try again.",
      );
      setWorkspaceRenameOpen(false);
    } finally {
      setWorkspaceRenaming(false);
    }
  };

  const handleDeleteWorkspace = async () => {
    if (workspaceDeletingRef.current) return;

    workspaceDeletingRef.current = true;
    setWorkspaceDeleting(true);
    setWorkspaceActionError("");

    try {
      await api.delete(`/workspaces/${workspaceId}`);
      streamAbortRef.current?.abort();

      try {
        localStorage.removeItem(`devpilot-active-chat-${workspaceId}`);
      } catch {
        // Ignore storage errors
      }

      navigate("/", { replace: true });
    } catch (err) {
      setWorkspaceActionError(
        err.response?.data?.message ||
          "Failed to delete workspace. Please try again.",
      );
      setWorkspaceDeleteOpen(false);
      // Re-fetch workspace to reflect any partial isDeleting state
      try {
        const refreshed = await api.get(`/workspaces/${workspaceId}`);
        setWorkspace(refreshed.data.workspace);
      } catch {
        // Ignore secondary fetch error
      }
    } finally {
      workspaceDeletingRef.current = false;
      setWorkspaceDeleting(false);
    }
  };

  // Close export dropdown on outside click or Escape
  useEffect(() => {
    if (!exportMenuOpen) return;

    const handleClickOutside = (event) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target)
      ) {
        setExportMenuOpen(false);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setExportMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [exportMenuOpen]);

  // Close mobile chat sidebar on Escape and lock background scroll
  useEffect(() => {
    if (!sidebarOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setSidebarOpen(false);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [sidebarOpen]);

  // Abort active stream on workspace change or unmount
  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
    };
  }, [workspaceId]);

  const scrollMessagesToBottomIfNeeded = useCallback(() => {
    const container = messagesScrollRef.current;
    if (!container || !isNearBottomRef.current) {
      return;
    }
    container.scrollTop = container.scrollHeight;
  }, []);

  useEffect(() => {
    scrollMessagesToBottomIfNeeded();
  }, [chatMessages, scrollMessagesToBottomIfNeeded]);

  const handleMessagesScroll = () => {
    const container = messagesScrollRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 80;
  };

  // Auto-resize composer textarea subtly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [chatQuestion]);

  const fetchWorkspaceChats = useCallback(
    async (silent = false) => {
      try {
        if (!silent) {
          setChatsLoading(true);
          setChatsError("");
        }

        const response = await api.get(
          `/ai/workspaces/${workspaceId}/chats`,
        );

        setWorkspaceChats(response.data.chats || []);
      } catch (err) {
        if (!silent) {
          setChatsError(
            err.response?.data?.message || "Failed to load conversations.",
          );
        }
      } finally {
        if (!silent) {
          setChatsLoading(false);
        }
      }
    },
    [workspaceId],
  );

  // Load chat list and restore last selected conversation
  useEffect(() => {
    let cancelled = false;

    const initializeChats = async () => {
      setChatMessages([]);
      setChatQuestion("");
      setChatError("");
      setSuggestions([]);
      setSuggestionsDismissed(false);
      setActiveChatId(null);
      setHistoryHasMore(false);
      setHistoryCursor(null);
      setChatsLoading(true);
      setHistoryLoading(true);
      setChatsError("");

      const storageKey = `devpilot-active-chat-${workspaceId}`;
      const savedChatId = localStorage.getItem(storageKey);

      try {
        const chatsResponse = await api.get(
          `/ai/workspaces/${workspaceId}/chats`,
        );

        if (cancelled) return;

        const chats = chatsResponse.data.chats || [];
        setWorkspaceChats(chats);
        setChatsLoading(false);

        const savedChatExists = chats.some((chat) => chat._id === savedChatId);

        if (!savedChatId || !savedChatExists) {
          if (savedChatId) {
            localStorage.removeItem(storageKey);
          }
          return;
        }

        const historyResponse = await api.get(
          `/ai/chats/${savedChatId}/messages?limit=20`,
        );

        if (cancelled) return;

        const { chat, messages, hasMore, nextCursor } = historyResponse.data;

        setActiveChatId(chat._id);
        setChatMessages(messages || []);
        setHistoryHasMore(Boolean(hasMore));
        setHistoryCursor(nextCursor || null);
      } catch (err) {
        if (cancelled) return;

        setChatsError(
          err.response?.data?.message || "Failed to restore conversations.",
        );

        localStorage.removeItem(storageKey);
      } finally {
        if (!cancelled) {
          setChatsLoading(false);
          setHistoryLoading(false);
        }
      }
    };

    initializeChats();

    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  // Fetch workspace details
  useEffect(() => {
    const fetchWorkspace = async () => {
      try {
        setLoading(true);
        setError("");
        setRetryError("");
        setRetrySuccess("");
        setDeleteError("");
        setDeleteSuccess("");
        setPreviewTarget(null);
        setWorkspaceMenuOpen(false);
        setWorkspaceActionError("");
        setWorkspaceRenameOpen(false);
        setWorkspaceDeleteOpen(false);

        const response = await api.get(`/workspaces/${workspaceId}`);
        setWorkspace(response.data.workspace);
      } catch (err) {
        setError(err.response?.data?.message || "Failed to load workspace");
      } finally {
        setLoading(false);
      }
    };

    fetchWorkspace();
  }, [workspaceId]);

  // Fetch workspace documents
  const fetchDocuments = useCallback(
    async (silent = false) => {
      if (silent && pollingInFlightRef.current) {
        return;
      }

      if (silent) {
        pollingInFlightRef.current = true;
      }

      try {
        if (!silent) {
          setDocumentsLoading(true);
          setDocumentsError("");
        }

        const response = await api.get(`/documents/${workspaceId}`);
        setDocuments(response.data.documents || []);
      } catch (err) {
        if (!silent) {
          setDocumentsError(
            err.response?.data?.message || "Failed to load documents",
          );
        }
      } finally {
        if (silent) {
          pollingInFlightRef.current = false;
        } else {
          setDocumentsLoading(false);
        }
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  // Keep workspace suggestions synced with completed document count
  const completedDocCount = documents.filter(
    (doc) => doc.embeddingStatus === "completed",
  ).length;
  const activeIndexingCount = documents.filter(
    (doc) =>
      doc.embeddingStatus === "pending" ||
      doc.embeddingStatus === "processing",
  ).length;
  const failedDocCount = documents.filter(
    (doc) => doc.embeddingStatus === "failed",
  ).length;

  useEffect(() => {
    let cancelled = false;

    const loadWorkspaceSuggestions = async () => {
      if (completedDocCount <= 0) {
        setWorkspaceSuggestions([]);
        return;
      }

      try {
        const response = await api.get(
          `/ai/workspaces/${workspaceId}/suggestions`,
        );

        if (!cancelled) {
          setWorkspaceSuggestions(response.data.suggestions || []);
        }
      } catch {
        if (!cancelled) {
          setWorkspaceSuggestions([]);
        }
      }
    };

    loadWorkspaceSuggestions();

    return () => {
      cancelled = true;
    };
  }, [workspaceId, completedDocCount]);

  // Adaptive non-overlapping polling while any document is pending or processing
  useEffect(() => {
    const isIndexing = documents.some(
      (document) =>
        document.embeddingStatus === "pending" ||
        document.embeddingStatus === "processing",
    );

    if (!isIndexing) {
      pollAttemptRef.current = 0;
      return;
    }

    const delays = [2000, 3000, 4500, 6000];
    const delay = delays[Math.min(pollAttemptRef.current, delays.length - 1)];

    const timeoutId = setTimeout(async () => {
      pollAttemptRef.current += 1;
      await fetchDocuments(true);
    }, delay);

    return () => clearTimeout(timeoutId);
  }, [documents, fetchDocuments]);

  // File selection helper (supports input + drag-and-drop)
  const applySelectedFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    setSelectedFiles(incoming);
    setUploadError("");
    setUploadSuccess("");
    setBulkUploadFailures([]);
  };

  const removeSelectedFile = (indexToRemove) => {
    setSelectedFiles((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    setUploadError("");
  };

  // Single or bulk PDF upload
  const handleUpload = async (event) => {
    event.preventDefault();

    if (!selectedFiles.length) {
      setUploadError("Please select at least one PDF file.");
      return;
    }

    if (selectedFiles.length > MAX_BULK_FILES) {
      setUploadError(
        `You can upload at most ${MAX_BULK_FILES} PDFs at a time.`,
      );
      return;
    }

    for (const file of selectedFiles) {
      const isPdf =
        file.type === "application/pdf" ||
        file.name.toLowerCase().endsWith(".pdf");

      if (!isPdf) {
        setUploadError(`"${file.name}" is not a PDF file.`);
        return;
      }

      if (file.size > MAX_FILE_SIZE_BYTES) {
        setUploadError(`"${file.name}" exceeds the 5 MB file size limit.`);
        return;
      }
    }

    setUploading(true);
    setUploadError("");
    setUploadSuccess("");
    setBulkUploadFailures([]);

    try {
      if (selectedFiles.length === 1) {
        const formData = new FormData();
        formData.append("document", selectedFiles[0]);

        await api.post(`/documents/${workspaceId}`, formData);
        setUploadSuccess(
          `"${selectedFiles[0].name}" uploaded and queued for indexing.`,
        );
      } else {
        const formData = new FormData();
        for (const file of selectedFiles) {
          formData.append("documents", file);
        }

        const response = await api.post(
          `/documents/${workspaceId}/bulk`,
          formData,
        );
        const uploadedList = response.data.uploaded || [];
        const failedList = response.data.failed || [];

        if (uploadedList.length > 0) {
          setUploadSuccess(
            `${uploadedList.length} PDF${uploadedList.length === 1 ? "" : "s"} uploaded and queued for indexing.`,
          );
        }

        if (failedList.length > 0) {
          setBulkUploadFailures(failedList);
        }
      }

      setSelectedFiles([]);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      pollAttemptRef.current = 0;
      await fetchDocuments();
    } catch (err) {
      setUploadError(
        err.response?.data?.message ||
          "Failed to upload PDF. Please try again.",
      );
    } finally {
      setUploading(false);
    }
  };

  // Retry failed document indexing
  const handleRetry = async (documentId) => {
    if (retryingRef.current.has(documentId)) return;

    retryingRef.current.add(documentId);

    setRetryingIds((prev) => ({
      ...prev,
      [documentId]: true,
    }));

    setRetryError("");
    setRetrySuccess("");

    try {
      const response = await api.post(`/documents/${documentId}/retry`);
      const updatedDocument = response.data?.document;

      if (updatedDocument) {
        setDocuments((prev) =>
          prev.map((doc) =>
            doc._id === documentId
              ? {
                  ...doc,
                  embeddingStatus: updatedDocument.embeddingStatus,
                  processingStage: updatedDocument.processingStage || "queued",
                  processingError: "",
                }
              : doc,
          ),
        );
      }

      setRetrySuccess(
        response.data?.message || "Document indexing retry queued.",
      );

      pollAttemptRef.current = 0;
      await fetchDocuments(true);
    } catch (err) {
      setRetryError(
        err.response?.data?.message ||
          "Failed to retry document indexing. Please try again.",
      );
    } finally {
      retryingRef.current.delete(documentId);

      setRetryingIds((prev) => {
        const next = { ...prev };
        delete next[documentId];
        return next;
      });
    }
  };

  // Delete document (confirmed via accessible modal)
  const confirmDeleteDocument = async () => {
    if (!docPendingDelete) return;
    const { _id: documentId } = docPendingDelete;

    setDeletingIds((prev) => ({
      ...prev,
      [documentId]: true,
    }));

    setDeleteError("");
    setDeleteSuccess("");

    try {
      const response = await api.delete(`/documents/${documentId}`);

      setDocuments((prev) =>
        prev.filter((document) => document._id !== documentId),
      );

      if (previewTarget?.documentId === documentId) {
        setPreviewTarget(null);
      }

      setDeleteSuccess(
        response.data?.message || "Document deleted successfully.",
      );
      setDocPendingDelete(null);
    } catch (err) {
      setDeleteError(
        err.response?.data?.message ||
          "Failed to delete document. Please try again.",
      );
      setDocPendingDelete(null);
    } finally {
      setDeletingIds((prev) => {
        const next = { ...prev };
        delete next[documentId];
        return next;
      });
    }
  };

  // Start a new conversation
  const handleNewChat = () => {
    if (deletingChatId) return;

    setExportMenuOpen(false);
    setActiveChatId(null);
    setChatMessages([]);
    setChatQuestion("");
    setChatError("");
    setStreamingStatus("");
    setSuggestions([]);
    setSuggestionsDismissed(false);
    setHistoryHasMore(false);
    setHistoryCursor(null);
    setSidebarOpen(false);
    setActiveTab("chat");
    isNearBottomRef.current = true;

    localStorage.removeItem(`devpilot-active-chat-${workspaceId}`);
  };

  // Open selected conversation
  const handleSelectChat = async (chatId) => {
    if (
      !chatId ||
      chatId === activeChatId ||
      historyLoading ||
      deletingChatId
    ) {
      setSidebarOpen(false);
      return;
    }

    setExportMenuOpen(false);
    setSidebarOpen(false);
    setActiveTab("chat");
    setHistoryLoading(true);
    setChatError("");
    setChatMessages([]);
    setSuggestions([]);
    setSuggestionsDismissed(false);
    setHistoryHasMore(false);
    setHistoryCursor(null);

    try {
      const response = await api.get(`/ai/chats/${chatId}/messages?limit=20`);

      const { chat, messages, hasMore, nextCursor } = response.data;

      setActiveChatId(chat._id);
      setChatMessages(messages || []);
      setHistoryHasMore(Boolean(hasMore));
      setHistoryCursor(nextCursor || null);
      isNearBottomRef.current = true;

      localStorage.setItem(`devpilot-active-chat-${workspaceId}`, chat._id);
    } catch (err) {
      setChatError(
        err.response?.data?.message || "Failed to load this conversation.",
      );
    } finally {
      setHistoryLoading(false);
    }
  };

  // Submit rename conversation (via accessible modal)
  const submitRenameChat = async (trimmedTitle) => {
    const chat = chatPendingRename;
    if (!chat || renamingChatId || chatSending || deletingChatId) return;

    if (trimmedTitle === chat.title) {
      setChatPendingRename(null);
      return;
    }

    setRenamingChatId(chat._id);
    setChatsError("");

    try {
      const response = await api.patch(`/ai/chats/${chat._id}`, {
        title: trimmedTitle,
      });

      const updatedChat = response.data.chat;

      setWorkspaceChats((previousChats) =>
        previousChats.map((item) =>
          item._id === chat._id
            ? {
                ...item,
                title: updatedChat.title,
              }
            : item,
        ),
      );
      setChatPendingRename(null);
    } catch (err) {
      setChatsError(
        err.response?.data?.message || "Failed to rename conversation.",
      );
      setChatPendingRename(null);
    } finally {
      setRenamingChatId(null);
    }
  };

  // Confirm delete conversation (via accessible modal)
  const confirmDeleteChat = async () => {
    const chat = chatPendingDelete;
    if (
      !chat ||
      deletingChatId ||
      chatSending ||
      renamingChatId ||
      historyLoading
    ) {
      return;
    }

    setDeletingChatId(chat._id);
    setChatsError("");
    setChatError("");

    try {
      await api.delete(`/ai/chats/${chat._id}`);

      setWorkspaceChats((previousChats) =>
        previousChats.filter((item) => item._id !== chat._id),
      );

      if (activeChatId === chat._id) {
        setExportMenuOpen(false);
        setActiveChatId(null);
        setChatMessages([]);
        setChatQuestion("");
        setSuggestions([]);
        setHistoryHasMore(false);
        setHistoryCursor(null);

        localStorage.removeItem(`devpilot-active-chat-${workspaceId}`);
      }
      setChatPendingDelete(null);
    } catch (err) {
      setChatsError(
        err.response?.data?.message ||
          "Failed to delete conversation. Please try again.",
      );
      setChatPendingDelete(null);
    } finally {
      setDeletingChatId(null);
    }
  };

  // Export conversation
  const handleExportChat = async (format) => {
    if (!activeChatId || exportingFormat) return;

    setExportMenuOpen(false);
    setExportingFormat(format);
    setChatError("");

    try {
      const response = await api.get(
        `/ai/chats/${activeChatId}/export?format=${format}&workspaceId=${workspaceId}`,
        {
          responseType: "blob",
        },
      );

      const currentChat = workspaceChats.find((c) => c._id === activeChatId);
      const safeBase =
        (currentChat?.title || "conversation")
          .replace(/[^a-zA-Z0-9-_ ]+/g, "")
          .trim()
          .replace(/\s+/g, "-")
          .slice(0, 50) || "conversation";

      const url = window.URL.createObjectURL(response.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${safeBase}.${format}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setChatError("Failed to export conversation. Please try again.");
    } finally {
      setExportingFormat("");
    }
  };

  // Load older messages
  const loadOlderMessages = async () => {
    if (
      !activeChatId ||
      !historyHasMore ||
      !historyCursor ||
      loadingOlder
    ) {
      return;
    }

    setLoadingOlder(true);
    setChatError("");

    try {
      const response = await api.get(
        `/ai/chats/${activeChatId}/messages?limit=20&before=${historyCursor}`,
      );

      const { messages, hasMore, nextCursor } = response.data;
      const olderMessages = messages || [];

      setChatMessages((prev) => {
        const existingIds = new Set(
          prev.map((message) => message._id).filter(Boolean),
        );

        const uniqueOlderMessages = olderMessages.filter(
          (message) => !message._id || !existingIds.has(message._id),
        );

        return [...uniqueOlderMessages, ...prev];
      });

      setHistoryHasMore(Boolean(hasMore));
      setHistoryCursor(nextCursor || null);
    } catch (err) {
      setChatError(
        err.response?.data?.message ||
          "Failed to load older messages. Please try again.",
      );
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleStopGeneration = () => {
    streamAbortRef.current?.abort();
  };

  // Submit question via SSE streaming (with chat-switching isolation & retry safety)
  const handleSubmitChatQuestion = async (question, retryClientId = null) => {
    const trimmedQuestion = question.trim();

    if (!trimmedQuestion || chatSending || historyLoading || deletingChatId) {
      return;
    }

    const originChatId = activeChatId;
    const originViewKey = originChatId || "new";
    const stamp = `${Date.now()}-${Math.random()}`;
    const clientMessageId = `local-${stamp}`;
    const assistantClientId = `assistant-${stamp}`;

    const abortController = new AbortController();
    streamAbortRef.current = abortController;

    setChatError("");
    setChatSending(true);
    setStreamingStatus("retrieving");
    setSuggestionsDismissed(false);
    isNearBottomRef.current = true;

    if (!retryClientId) {
      setChatQuestion("");
    }

    setChatMessages((prev) => {
      const filtered = retryClientId
        ? prev.filter((msg) => msg.clientId !== retryClientId)
        : prev;

      return [
        ...filtered,
        {
          clientId: clientMessageId,
          role: "user",
          content: trimmedQuestion,
        },
        {
          clientId: assistantClientId,
          role: "assistant",
          content: "",
          sources: [],
          streaming: true,
        },
      ];
    });

    let streamCompleted = false;
    let streamErrorEvent = null;

    try {
      await streamAskQuestion({
        question: trimmedQuestion,
        workspaceId,
        chatId: originChatId,
        signal: abortController.signal,
        onEvent: (eventName, data) => {
          const isViewingOrigin = activeViewKeyRef.current === originViewKey;

          if (eventName === "status") {
            if (isViewingOrigin) {
              setStreamingStatus(data?.stage || "generating");
            }
            return;
          }

          if (eventName === "token") {
            if (!isViewingOrigin || !data?.delta) return;

            setStreamingStatus("generating");
            setChatMessages((prev) =>
              prev.map((msg) =>
                msg.clientId === assistantClientId
                  ? { ...msg, content: `${msg.content}${data.delta}` }
                  : msg,
              ),
            );
            return;
          }

          if (eventName === "error") {
            streamErrorEvent = new Error(
              data?.message || "Failed to generate an answer.",
            );
            return;
          }

          if (eventName === "done") {
            streamCompleted = true;

            if (data?.chatId) {
              const nowIso = new Date().toISOString();
              setWorkspaceChats((previousChats) => {
                if (previousChats.some((item) => item._id === data.chatId)) {
                  return previousChats.map((item) =>
                    item._id === data.chatId
                      ? { ...item, lastMessageAt: nowIso }
                      : item,
                  );
                }

                return [
                  {
                    _id: data.chatId,
                    title: data.chatTitle || "New Chat",
                    workspace: workspaceId,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                    lastMessageAt: nowIso,
                  },
                  ...previousChats,
                ];
              });

              fetchWorkspaceChats(true);
            }

            if (isViewingOrigin) {
              if (!originChatId && data?.chatId) {
                setActiveChatId(data.chatId);
                localStorage.setItem(
                  `devpilot-active-chat-${workspaceId}`,
                  data.chatId,
                );
              }

              setChatMessages((prev) =>
                prev.map((msg) =>
                  msg.clientId === assistantClientId
                    ? {
                        ...msg,
                        _id: data?.messageId || msg._id,
                        content: data?.answer ?? msg.content,
                        sources: data?.sources || [],
                        streaming: false,
                      }
                    : msg,
                ),
              );

              if (Array.isArray(data?.suggestions)) {
                setSuggestions(data.suggestions);
              }
            }
          }
        },
      });

      if (streamErrorEvent) {
        throw streamErrorEvent;
      }

      if (!streamCompleted && !abortController.signal.aborted) {
        throw new Error("Response stream ended unexpectedly.");
      }
    } catch (err) {
      const isUserAborted =
        err?.name === "AbortError" || abortController.signal.aborted;

      if (activeViewKeyRef.current === originViewKey) {
        setChatMessages((prev) =>
          prev
            .filter((msg) => msg.clientId !== assistantClientId)
            .map((msg) =>
              msg.clientId === clientMessageId
                ? {
                    ...msg,
                    failed: true,
                    stopped: isUserAborted,
                  }
                : msg,
            ),
        );

        if (isUserAborted) {
          setChatError("Generation stopped before completion.");
        } else {
          setChatError(
            err?.message || "Failed to generate an answer. Please try again.",
          );
        }
      }
    } finally {
      if (streamAbortRef.current === abortController) {
        streamAbortRef.current = null;
      }
      setChatSending(false);
      setStreamingStatus("");
    }
  };

  // Ask AI
  const handleAskAI = async (event) => {
    event?.preventDefault();
    await handleSubmitChatQuestion(chatQuestion);
  };

  const handleComposerKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (
        chatQuestion.trim() &&
        !chatSending &&
        !historyLoading &&
        !deletingChatId
      ) {
        handleSubmitChatQuestion(chatQuestion);
      }
    }
  };

  const activeChat = workspaceChats.find((c) => c._id === activeChatId);
  const displayedSuggestions = suggestionsDismissed
    ? []
    : chatMessages.length === 0 && !activeChatId
      ? workspaceSuggestions
      : suggestions;

  /* ------------------------ Loading / Error Views ------------------------ */
  if (loading) {
    return (
      <div className="space-y-6 animate-dp-fade">
        <Skeleton className="h-4 w-32" />
        <div className="flex items-center justify-between border-b border-line pb-5">
          <div className="space-y-2">
            <Skeleton className="h-7 w-56" />
            <Skeleton className="h-4 w-80" />
          </div>
          <Skeleton className="h-9 w-44 rounded-xl" />
        </div>
        <Skeleton className="h-[34rem] w-full rounded-2xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Alert variant="error">{error}</Alert>
        <div className="mt-4">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4F46E5] hover:underline dark:text-[#818CF8]"
          >
            <IconArrowLeft className="h-4 w-4" />
            Back to workspaces
          </Link>
        </div>
      </div>
    );
  }

  /* ------------------------ Reusable Sidebar JSX ------------------------- */
  const renderChatSidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="p-3">
        <Button
          variant="primary"
          size="md"
          onClick={handleNewChat}
          disabled={Boolean(deletingChatId)}
          className="w-full"
        >
          <IconPlus className="h-4 w-4" />
          <span>New chat</span>
        </Button>
      </div>

      <div className="flex items-center justify-between px-3.5 pb-2 pt-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
          History
        </span>

        <button
          type="button"
          onClick={() => fetchWorkspaceChats()}
          disabled={chatsLoading || Boolean(deletingChatId)}
          title="Refresh conversations"
          aria-label="Refresh conversations"
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted transition hover:bg-subtle hover:text-ink disabled:opacity-40"
        >
          <IconRefresh
            className={`h-3.5 w-3.5 ${chatsLoading ? "animate-spin" : ""}`}
          />
        </button>
      </div>

      {chatsError && (
        <div className="px-3 pb-2">
          <Alert variant="error" className="px-2.5 py-2 text-xs">
            {chatsError}
          </Alert>
        </div>
      )}

      <div className="dp-scroll flex-1 space-y-1 overflow-y-auto px-2 pb-3">
        {chatsLoading && (
          <div className="space-y-2 px-1 py-2">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-11 w-full rounded-lg" />
            ))}
          </div>
        )}

        {!chatsLoading && !chatsError && workspaceChats.length === 0 && (
          <p className="mx-1 mt-2 rounded-xl border border-dashed border-line-strong px-3 py-5 text-center text-xs leading-5 text-ink-muted">
            No conversations yet. Ask a question to start a thread.
          </p>
        )}

        {workspaceChats.map((chat) => {
          const isActive = activeChatId === chat._id;
          return (
            <div
              key={chat._id}
              className={`group relative flex items-center gap-1 rounded-xl px-2.5 py-2 transition-colors duration-150 ${
                isActive
                  ? "bg-[var(--brand-soft)] text-ink"
                  : "text-ink-secondary hover:bg-subtle hover:text-ink"
              }`}
            >
              {isActive && (
                <span
                  className="absolute left-0 top-2.5 bottom-2.5 w-0.5 rounded-full bg-[#4F46E5] dark:bg-[#818CF8]"
                  aria-hidden="true"
                />
              )}

              <button
                type="button"
                onClick={() => handleSelectChat(chat._id)}
                disabled={
                  historyLoading ||
                  Boolean(renamingChatId) ||
                  Boolean(deletingChatId)
                }
                className="min-w-0 flex-1 text-left disabled:opacity-50"
              >
                <span
                  title={chat.title || "New Chat"}
                  className={`block truncate text-sm ${
                    isActive ? "font-semibold text-ink" : "font-medium text-ink"
                  }`}
                >
                  {chat.title || "New Chat"}
                </span>

                <span className="mt-0.5 block text-[11px] text-ink-muted">
                  {chat.lastMessageAt
                    ? new Date(chat.lastMessageAt).toLocaleDateString(
                        undefined,
                        { month: "short", day: "numeric" },
                      )
                    : new Date(chat.createdAt).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                </span>
              </button>

              <div
                className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                  isActive
                    ? "opacity-100"
                    : "opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setChatPendingRename(chat)}
                  disabled={
                    chatSending ||
                    Boolean(renamingChatId) ||
                    Boolean(deletingChatId)
                  }
                  title="Rename conversation"
                  aria-label="Rename conversation"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-surface hover:text-ink disabled:opacity-40"
                >
                  {renamingChatId === chat._id ? (
                    <IconSpinner className="h-3.5 w-3.5" />
                  ) : (
                    <IconPencil className="h-3.5 w-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setChatPendingDelete(chat)}
                  disabled={
                    chatSending ||
                    Boolean(renamingChatId) ||
                    Boolean(deletingChatId) ||
                    historyLoading
                  }
                  title="Delete conversation"
                  aria-label="Delete conversation"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:opacity-40 dark:hover:bg-red-500/15 dark:hover:text-red-400"
                >
                  {deletingChatId === chat._id ? (
                    <IconSpinner className="h-3.5 w-3.5" />
                  ) : (
                    <IconTrash className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-5 animate-dp-fade">
      {/* Workspace Header & Tab Switcher */}
      <header className="flex flex-col gap-4 border-b border-line pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary transition hover:text-ink"
          >
            <IconArrowLeft className="h-3.5 w-3.5" />
            <span>All workspaces</span>
          </Link>

          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <h1 className="truncate text-2xl font-bold tracking-tight text-ink sm:text-[26px]">
              {workspace.name}
            </h1>

            {activeIndexingCount > 0 && (
              <Badge variant="blue" dot pulse>
                {activeIndexingCount} indexing
              </Badge>
            )}

            {activeIndexingCount === 0 && completedDocCount > 0 && (
              <Badge variant="teal" dot>
                {completedDocCount}{" "}
                {completedDocCount === 1 ? "doc indexed" : "docs indexed"}
              </Badge>
            )}

            {failedDocCount > 0 && (
              <Badge variant="error" dot>
                {failedDocCount} failed
              </Badge>
            )}
          </div>

          <p className="mt-1 max-w-2xl text-sm text-ink-secondary">
            {workspace.description || "Upload PDFs and ask document-grounded questions."}
          </p>
        </div>

        {/* Segmented View Tabs + Workspace Actions */}
        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
          <div
            role="tablist"
            aria-label="Workspace sections"
            className="inline-flex rounded-xl border border-line bg-subtle/80 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "chat"}
              onClick={() => setActiveTab("chat")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition-all ${
                activeTab === "chat"
                  ? "bg-surface text-ink shadow-dp-xs"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              <IconMessageSquare className="h-4 w-4" />
              <span>AI Chat</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "documents"}
              onClick={() => setActiveTab("documents")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition-all ${
                activeTab === "documents"
                  ? "bg-surface text-ink shadow-dp-xs"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              <IconFileText className="h-4 w-4" />
              <span>Documents</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none tabular-nums ${
                  activeTab === "documents"
                    ? "bg-subtle text-ink"
                    : "bg-surface/80 text-ink-secondary"
                }`}
              >
                {documents.length}
              </span>
            </button>
          </div>

          {/* Workspace three-dot actions menu */}
          <div className="relative" ref={workspaceMenuRef}>
            <button
              type="button"
              onClick={() => setWorkspaceMenuOpen((prev) => !prev)}
              aria-label="Workspace actions"
              aria-haspopup="menu"
              aria-expanded={workspaceMenuOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface text-ink-secondary shadow-dp-xs transition hover:border-line-strong hover:bg-subtle hover:text-ink"
            >
              <IconMoreVertical className="h-4 w-4" />
            </button>

            {workspaceMenuOpen && (
              <div
                role="menu"
                aria-label="Workspace actions menu"
                className="absolute right-0 z-20 mt-1.5 w-48 rounded-xl border border-line bg-elevated p-1.5 shadow-dp-lg animate-dp-modal"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={Boolean(workspace.isDeleting)}
                  onClick={() => {
                    setWorkspaceMenuOpen(false);
                    setWorkspaceRenameOpen(true);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <IconPencil className="h-3.5 w-3.5 text-ink-secondary" />
                  <span>Rename workspace</span>
                </button>

                <div className="my-1 h-px bg-line" />

                <button
                  type="button"
                  role="menuitem"
                  disabled={workspaceDeleting}
                  onClick={() => {
                    setWorkspaceMenuOpen(false);
                    setWorkspaceDeleteOpen(true);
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
        </div>
      </header>

      {workspace.isDeleting && (
        <Alert variant="warning">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs sm:text-sm">
              A previous deletion attempt for this workspace did not finish.
              New uploads and chats are paused until cleanup completes.
            </span>
            <Button
              size="sm"
              variant="danger"
              loading={workspaceDeleting}
              onClick={() => setWorkspaceDeleteOpen(true)}
            >
              Retry delete
            </Button>
          </div>
        </Alert>
      )}

      {workspaceActionError && (
        <Alert variant="error" onDismiss={() => setWorkspaceActionError("")}>
          {workspaceActionError}
        </Alert>
      )}

      {/* ================================================================= */}
      {/* TAB 1: DOCUMENTS & UPLOAD                                          */}
      {/* ================================================================= */}
      {activeTab === "documents" && (
        <div className="space-y-6 animate-dp-fade">
          {/* Upload Dropzone Card */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-dp-xs sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Upload PDF documentation
                </h2>
                <p className="mt-1 text-sm text-ink-secondary">
                  Add up to {MAX_BULK_FILES} PDF files (max 5 MB each). Text is
                  extracted, chunked, and indexed automatically.
                </p>
              </div>
              <Badge variant="neutral">PDF · Max 5 MB</Badge>
            </div>

            <form onSubmit={handleUpload} className="mt-5 space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  applySelectedFiles(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`group flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-9 text-center transition-all duration-150 ${
                  isDragging
                    ? "border-[#4F46E5] bg-[var(--brand-soft)]"
                    : "border-line-strong bg-subtle/40 hover:border-[#4F46E5]/60 hover:bg-subtle/70"
                }`}
              >
                <div
                  className={`flex h-12 w-12 items-center justify-center rounded-xl border transition-colors ${
                    isDragging
                      ? "border-[var(--brand-border)] bg-surface text-[#4F46E5]"
                      : "border-line bg-surface text-ink-secondary group-hover:text-[#4F46E5] dark:group-hover:text-[#818CF8]"
                  }`}
                >
                  <IconUpload className="h-5 w-5" />
                </div>

                <p className="mt-3.5 text-sm font-medium text-ink">
                  <span className="text-[#4F46E5] dark:text-[#818CF8]">
                    Click to browse
                  </span>{" "}
                  or drag and drop PDFs here
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  Supports single or bulk upload (up to {MAX_BULK_FILES} files)
                </p>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  multiple
                  onChange={(event) => applySelectedFiles(event.target.files)}
                  className="sr-only"
                  aria-label="Select PDF files"
                />
              </div>

              {/* Selected files list */}
              {selectedFiles.length > 0 && (
                <div className="space-y-2 rounded-xl border border-line bg-subtle/40 p-3">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-semibold text-ink">
                      Selected files ({selectedFiles.length}/{MAX_BULK_FILES})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFiles([]);
                        if (fileInputRef.current)
                          fileInputRef.current.value = "";
                      }}
                      className="text-xs font-medium text-ink-secondary hover:text-ink"
                    >
                      Clear all
                    </button>
                  </div>

                  <ul className="space-y-1.5">
                    {selectedFiles.map((file, idx) => (
                      <li
                        key={`${file.name}-${idx}`}
                        className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <IconFileText className="h-4 w-4 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
                          <span className="truncate font-medium text-ink">
                            {file.name}
                          </span>
                          <span className="shrink-0 text-ink-muted">
                            {formatFileSize(file.size)}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeSelectedFile(idx)}
                          aria-label={`Remove ${file.name}`}
                          className="rounded-md p-1 text-ink-muted transition hover:bg-subtle hover:text-ink"
                        >
                          <IconX className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {uploadError && (
                <Alert variant="error" onDismiss={() => setUploadError("")}>
                  {uploadError}
                </Alert>
              )}

              {uploadSuccess && (
                <Alert
                  variant="success"
                  onDismiss={() => setUploadSuccess("")}
                >
                  {uploadSuccess}
                </Alert>
              )}

              {bulkUploadFailures.length > 0 && (
                <Alert variant="error">
                  <p className="font-semibold">
                    Some files could not be uploaded:
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs">
                    {bulkUploadFailures.map((item, idx) => (
                      <li key={`${item.fileName}-${idx}`}>
                        <strong>{item.fileName}:</strong> {item.message}
                      </li>
                    ))}
                  </ul>
                </Alert>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-ink-muted">
                  Indexing runs in the background — you can continue chatting
                  while PDFs process.
                </p>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={uploading}
                  disabled={selectedFiles.length === 0}
                >
                  {!uploading && <IconUpload className="h-4 w-4" />}
                  <span>
                    {uploading
                      ? "Uploading..."
                      : selectedFiles.length > 1
                        ? `Upload ${selectedFiles.length} PDFs`
                        : "Upload PDF"}
                  </span>
                </Button>
              </div>
            </form>
          </section>

          {/* Project Documents List */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-dp-xs sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Project documents
                </h2>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  {documents.length === 0
                    ? "No PDFs uploaded yet."
                    : `${completedDocCount} of ${documents.length} ready for AI search.`}
                </p>
              </div>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => fetchDocuments()}
                disabled={documentsLoading}
              >
                <IconRefresh
                  className={`h-3.5 w-3.5 ${documentsLoading ? "animate-spin" : ""}`}
                />
                <span>Refresh</span>
              </Button>
            </div>

            <div className="mt-4 space-y-2.5 empty:hidden">
              {retryError && (
                <Alert variant="error" onDismiss={() => setRetryError("")}>
                  {retryError}
                </Alert>
              )}
              {retrySuccess && (
                <Alert variant="success" onDismiss={() => setRetrySuccess("")}>
                  {retrySuccess}
                </Alert>
              )}
              {deleteError && (
                <Alert variant="error" onDismiss={() => setDeleteError("")}>
                  {deleteError}
                </Alert>
              )}
              {deleteSuccess && (
                <Alert
                  variant="success"
                  onDismiss={() => setDeleteSuccess("")}
                >
                  {deleteSuccess}
                </Alert>
              )}
            </div>

            {documentsLoading && (
              <div className="mt-5 space-y-3">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="flex items-center gap-3 rounded-xl border border-line p-4"
                  >
                    <Skeleton className="h-10 w-10 rounded-lg" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-4 w-1/3" />
                      <Skeleton className="h-3 w-1/4" />
                    </div>
                    <Skeleton className="h-6 w-20 rounded-full" />
                  </div>
                ))}
              </div>
            )}

            {!documentsLoading && documentsError && (
              <div className="mt-5">
                <Alert variant="error">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span>{documentsError}</span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => fetchDocuments()}
                    >
                      Try again
                    </Button>
                  </div>
                </Alert>
              </div>
            )}

            {!documentsLoading && !documentsError && documents.length === 0 && (
              <EmptyState
                className="mt-5"
                icon={<IconFileText className="h-6 w-6" />}
                title="No documents uploaded yet"
                description="Upload your first PDF above so DevPilot AI can answer questions grounded in your project documentation."
              />
            )}

            {!documentsLoading && !documentsError && documents.length > 0 && (
              <div className="mt-5 space-y-3">
                {documents.map((document) => {
                  const badge = getStageBadge(document);

                  return (
                    <div
                      key={document._id}
                      className="rounded-xl border border-line bg-canvas/50 p-4 transition-colors hover:border-line-strong hover:bg-surface"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                        <div className="flex min-w-0 flex-1 items-center gap-3.5">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-xs font-bold tracking-tight text-[#DC2626] dark:text-red-400">
                            PDF
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-ink">
                              {document.name}
                            </p>

                            <p className="mt-0.5 text-xs text-ink-secondary">
                              {document.fileSize > 0 &&
                                `${formatFileSize(document.fileSize)} · `}
                              {document.totalPages > 0 &&
                                `${document.totalPages} ${document.totalPages === 1 ? "page" : "pages"} · `}
                              Uploaded{" "}
                              {new Date(
                                document.createdAt,
                              ).toLocaleDateString()}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          <Badge
                            variant={badge.variant}
                            dot
                            pulse={badge.isActive}
                          >
                            {badge.label}
                          </Badge>

                          {document.embeddingStatus === "completed" && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setPreviewTarget({
                                  documentId: document._id,
                                  documentName: document.name,
                                })
                              }
                            >
                              <IconEye className="h-3.5 w-3.5" />
                              <span>Preview</span>
                            </Button>
                          )}

                          {document.embeddingStatus === "failed" && (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={Boolean(retryingIds[document._id])}
                              onClick={() => handleRetry(document._id)}
                            >
                              {!retryingIds[document._id] && (
                                <IconRefresh className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {retryingIds[document._id]
                                  ? "Retrying..."
                                  : "Retry"}
                              </span>
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="danger-soft"
                            loading={Boolean(deletingIds[document._id])}
                            onClick={() => setDocPendingDelete(document)}
                          >
                            {!deletingIds[document._id] && (
                              <IconTrash className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {deletingIds[document._id]
                                ? "Deleting..."
                                : "Delete"}
                            </span>
                          </Button>
                        </div>
                      </div>

                      {badge.isActive && (
                        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                          <div
                            className={`h-full w-2/5 rounded-full animate-dp-progress ${badge.barColor}`}
                          />
                        </div>
                      )}

                      {document.embeddingStatus === "failed" &&
                        document.processingError && (
                          <div className="mt-3">
                            <Alert variant="error" className="py-2 text-xs">
                              {document.processingError}
                            </Alert>
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: AI CHAT (HERO EXPERIENCE)                                   */}
      {/* ================================================================= */}
      {activeTab === "chat" && (
        <section className="relative flex min-h-[28rem] h-[calc(100dvh-13.5rem)] max-h-[54rem] overflow-hidden rounded-2xl border border-line bg-surface shadow-dp-sm md:min-h-[34rem] md:h-[calc(100dvh-14.5rem)]">
          {/* Desktop Sidebar */}
          <aside className="hidden w-64 shrink-0 border-r border-line bg-canvas/50 md:block lg:w-72">
            {renderChatSidebarContent()}
          </aside>

          {/* Mobile Sidebar Slide-Over Drawer */}
          {sidebarOpen && (
            <div
              className="fixed inset-0 z-40 flex bg-slate-950/50 backdrop-blur-[2px] animate-dp-fade md:hidden"
              onClick={() => setSidebarOpen(false)}
              role="dialog"
              aria-modal="true"
              aria-label="Conversation history"
            >
              <aside
                className="flex h-full w-72 max-w-[85vw] flex-col border-r border-line bg-elevated shadow-dp-lg animate-dp-drawer-left"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                  <span className="text-sm font-semibold text-ink">
                    Conversations
                  </span>
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(false)}
                    aria-label="Close sidebar"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition hover:bg-subtle hover:text-ink"
                  >
                    <IconX className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-hidden">
                  {renderChatSidebarContent()}
                </div>
              </aside>
            </div>
          )}

          {/* Main Chat Column */}
          <div className="flex min-w-0 flex-1 flex-col bg-surface">
            {/* Chat Header Bar */}
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  aria-label="Open conversations sidebar"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-ink-secondary transition hover:bg-subtle hover:text-ink md:hidden"
                >
                  <IconSidebar className="h-4 w-4" />
                </button>

                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-ink sm:text-[15px]">
                    {activeChat?.title || "New conversation"}
                  </h2>
                  <p className="hidden truncate text-xs text-ink-muted sm:block">
                    {completedDocCount > 0
                      ? `Grounded across ${completedDocCount} indexed ${completedDocCount === 1 ? "document" : "documents"}`
                      : "Upload a PDF in Documents to enable grounded RAG answers"}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {activeChatId && chatMessages.length > 0 && (
                  <div className="relative" ref={exportMenuRef}>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={Boolean(exportingFormat)}
                      onClick={() => setExportMenuOpen((prev) => !prev)}
                      aria-expanded={exportMenuOpen}
                      aria-haspopup="menu"
                    >
                      {!exportingFormat && (
                        <IconDownload className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {exportingFormat
                          ? `Exporting ${exportingFormat.toUpperCase()}...`
                          : "Export"}
                      </span>
                      {!exportingFormat && (
                        <IconChevronDown className="h-3.5 w-3.5 opacity-70" />
                      )}
                    </Button>

                    {exportMenuOpen && (
                      <div
                        role="menu"
                        className="absolute right-0 z-20 mt-1.5 w-48 rounded-xl border border-line bg-elevated p-1.5 shadow-dp-lg animate-dp-modal"
                      >
                        <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                          Export format
                        </p>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => handleExportChat("md")}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-subtle"
                        >
                          <span>Markdown</span>
                          <span className="font-mono text-[10px] text-ink-muted">
                            .md
                          </span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => handleExportChat("pdf")}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-subtle"
                        >
                          <span>PDF Document</span>
                          <span className="font-mono text-[10px] text-ink-muted">
                            .pdf
                          </span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => handleExportChat("txt")}
                          className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-subtle"
                        >
                          <span>Plain Text</span>
                          <span className="font-mono text-[10px] text-ink-muted">
                            .txt
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Active background indexing notice (non-intrusive) */}
            {activeIndexingCount > 0 && (
              <div className="flex items-center justify-between gap-3 border-b border-line bg-[var(--blue-soft)] px-4 py-2 text-xs text-[var(--blue-text)] sm:px-5">
                <span className="flex items-center gap-2">
                  <IconSpinner className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {activeIndexingCount}{" "}
                    {activeIndexingCount === 1
                      ? "document is currently indexing"
                      : "documents are currently indexing"}{" "}
                    in the background.
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab("documents")}
                  className="shrink-0 font-semibold underline-offset-2 hover:underline"
                >
                  View status
                </button>
              </div>
            )}

            {/* Message Stream Scroll Area */}
            <div
              ref={messagesScrollRef}
              onScroll={handleMessagesScroll}
              className="dp-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-6"
            >
              <div className="mx-auto max-w-3xl space-y-6">
                {historyLoading && (
                  <div className="space-y-5">
                    <div className="flex justify-end">
                      <Skeleton className="h-12 w-2/3 rounded-2xl" />
                    </div>
                    <div className="flex items-start gap-3">
                      <Skeleton className="h-8 w-8 rounded-lg" />
                      <div className="flex-1 space-y-2.5">
                        <Skeleton className="h-4 w-3/4" />
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-5/6" />
                      </div>
                    </div>
                  </div>
                )}

                {!historyLoading && historyHasMore && (
                  <div className="flex justify-center pb-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={loadingOlder}
                      onClick={loadOlderMessages}
                    >
                      {loadingOlder
                        ? "Loading older messages..."
                        : "Load older messages"}
                    </Button>
                  </div>
                )}

                {/* Empty Chat Hero */}
                {chatMessages.length === 0 && !historyLoading && (
                  <div className="flex flex-col items-center justify-center py-8 text-center sm:py-12">
                    <BrandMark size="lg" />
                    <h3 className="mt-4 text-xl font-semibold tracking-tight text-ink">
                      Ask your documentation anything
                    </h3>
                    <p className="mt-1.5 max-w-md text-sm leading-6 text-ink-secondary">
                      {completedDocCount > 0
                        ? "DevPilot AI searches your indexed PDFs and answers with verifiable inline source citations."
                        : "Upload and index a PDF to unlock document-grounded answers, code examples, and source previews."}
                    </p>

                    {completedDocCount === 0 && (
                      <Button
                        variant="primary"
                        size="md"
                        onClick={() => setActiveTab("documents")}
                        className="mt-6"
                      >
                        <IconUpload className="h-4 w-4" />
                        <span>Upload your first PDF</span>
                      </Button>
                    )}

                    {/* Hero Suggested Question Cards */}
                    {completedDocCount > 0 &&
                      !suggestionsDismissed &&
                      displayedSuggestions.length > 0 && (
                        <div className="mt-8 w-full">
                          <p className="mb-3 flex items-center justify-center gap-1.5 text-xs font-medium text-ink-muted">
                            <IconSparkles className="h-3.5 w-3.5 text-[#0D9488] dark:text-[#2DD4BF]" />
                            <span>Suggested questions to get started</span>
                          </p>
                          <div className="grid grid-cols-1 gap-2.5 text-left sm:grid-cols-2">
                            {displayedSuggestions.map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                onClick={() =>
                                  handleSubmitChatQuestion(suggestion)
                                }
                                className="group flex items-start justify-between gap-3 rounded-xl border border-line bg-canvas/60 px-4 py-3 text-left text-sm leading-5 text-ink transition-all duration-150 hover:border-[var(--teal-border)] hover:bg-[var(--teal-soft)]/60"
                              >
                                <span className="line-clamp-2">
                                  {suggestion}
                                </span>
                                <IconArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted transition-all group-hover:translate-x-0.5 group-hover:text-[var(--teal-text)]" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                )}

                {/* Messages */}
                {chatMessages.map((message, index) => {
                  const isUser = message.role === "user";

                  if (isUser) {
                    return (
                      <div
                        key={message._id || message.clientId || index}
                        className="flex flex-col items-end animate-dp-slide-up"
                      >
                        <div className="max-w-[85%] rounded-2xl rounded-tr-md border border-[var(--brand-border)] bg-[var(--brand-soft)] px-4 py-3 text-[14.5px] leading-6 text-ink sm:max-w-[78%]">
                          <p className="whitespace-pre-wrap break-words">
                            {message.content}
                          </p>
                        </div>

                        {message.failed && (
                          <div className="mt-2 flex items-center gap-2.5 text-xs">
                            <span className="text-[#DC2626] dark:text-red-400">
                              {message.stopped
                                ? "Response stopped."
                                : "Failed to get an AI response."}
                            </span>
                            <Button
                              size="xs"
                              variant="secondary"
                              onClick={() =>
                                handleSubmitChatQuestion(
                                  message.content,
                                  message.clientId,
                                )
                              }
                              disabled={chatSending || historyLoading}
                            >
                              <IconRefresh className="h-3 w-3" />
                              <span>Retry</span>
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  }

                  /* Assistant message — clean editorial layout */
                  return (
                    <div
                      key={message._id || message.clientId || index}
                      className="flex items-start gap-3 animate-dp-slide-up sm:gap-3.5"
                    >
                      <div className="mt-0.5 shrink-0">
                        <BrandMark size="sm" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-ink">
                              DevPilot AI
                            </span>

                            {message.streaming && (
                              <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0D9488] dark:bg-[#2DD4BF]" />
                                {streamingStatus === "retrieving"
                                  ? "Searching documents..."
                                  : "Generating..."}
                              </span>
                            )}
                          </div>

                          {!message.streaming && message.content && (
                            <CopyMessageButton text={message.content} />
                          )}
                        </div>

                        {message.streaming && !message.content ? (
                          <div className="space-y-2.5 pt-1">
                            <p className="text-sm text-ink-secondary">
                              {streamingStatus === "retrieving"
                                ? "Searching workspace documents for relevant context..."
                                : "Synthesizing answer..."}
                            </p>
                            <div className="space-y-2">
                              <Skeleton className="h-3.5 w-5/6" />
                              <Skeleton className="h-3.5 w-3/5" />
                            </div>
                          </div>
                        ) : (
                          <MarkdownRenderer
                            content={message.content}
                            sources={message.sources}
                            streaming={Boolean(message.streaming)}
                            onSourceClick={(source) => setPreviewTarget(source)}
                          />
                        )}

                        {/* Source Citations Grid */}
                        {!message.streaming && message.sources?.length > 0 && (
                          <div className="mt-4 border-t border-line pt-3.5">
                            <p className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-ink-secondary">
                              <IconBookOpen className="h-3.5 w-3.5 text-[#0D9488] dark:text-[#2DD4BF]" />
                              <span>
                                Sources ({message.sources.length}) · click to
                                preview
                              </span>
                            </p>

                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {message.sources.map((source) => (
                                <button
                                  key={`${source.documentId}-${source.chunkIndex}`}
                                  type="button"
                                  onClick={() => setPreviewTarget(source)}
                                  className="group rounded-xl border border-line bg-canvas/60 p-3 text-left transition-all duration-150 hover:border-[var(--teal-border)] hover:bg-surface hover:shadow-dp-xs"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="inline-flex items-center rounded-md border border-[var(--teal-border)] bg-[var(--teal-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--teal-text)]">
                                      Source {source.sourceNumber}
                                    </span>

                                    <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                                      {Number.isInteger(source.pageNumber) && (
                                        <span>p. {source.pageNumber}</span>
                                      )}
                                      {typeof source.score === "number" && (
                                        <span className="font-medium text-ink-secondary">
                                          {Math.round(source.score * 100)}% match
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <p className="mt-2 truncate text-xs font-semibold text-ink group-hover:text-[#0F766E] dark:group-hover:text-[#5EEAD4]">
                                    {source.documentName || "Unknown document"}
                                  </p>

                                  {source.snippet && (
                                    <p className="mt-1 line-clamp-2 text-xs leading-4 text-ink-secondary">
                                      {source.snippet}
                                    </p>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottom Dock: Error + Follow-ups + Composer */}
            <div className="border-t border-line bg-canvas/40 px-4 pb-3.5 pt-3 sm:px-6">
              <div className="mx-auto max-w-3xl space-y-2.5">
                {chatError && (
                  <Alert
                    variant="error"
                    onDismiss={() => setChatError("")}
                    className="py-2 text-xs"
                  >
                    {chatError}
                  </Alert>
                )}

                {/* Follow-up suggestions (when conversation already has messages) */}
                {!chatSending &&
                  !historyLoading &&
                  chatMessages.length > 0 &&
                  displayedSuggestions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted">
                        <IconSparkles className="h-3 w-3 text-[#0D9488] dark:text-[#2DD4BF]" />
                        Follow-up:
                      </span>
                      {displayedSuggestions.map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          onClick={() => handleSubmitChatQuestion(suggestion)}
                          className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink-secondary transition hover:border-[var(--teal-border)] hover:bg-[var(--teal-soft)] hover:text-[var(--teal-text)]"
                        >
                          {suggestion}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setSuggestionsDismissed(true)}
                        aria-label="Dismiss suggestions"
                        title="Dismiss suggestions"
                        className="ml-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full text-ink-muted transition hover:bg-subtle hover:text-ink"
                      >
                        <IconX className="h-3 w-3" />
                      </button>
                    </div>
                  )}

                {/* Modern Composer */}
                <form
                  onSubmit={handleAskAI}
                  className="flex items-end gap-2 rounded-2xl border border-line bg-surface p-2 shadow-dp-xs transition-colors focus-within:border-[#4F46E5] focus-within:ring-2 focus-within:ring-[#4F46E5]/15"
                >
                  <button
                    type="button"
                    onClick={() => setActiveTab("documents")}
                    title="Manage or upload PDF documents"
                    aria-label="Upload PDF documents"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-secondary transition hover:bg-subtle hover:text-ink"
                  >
                    <IconPaperclip className="h-4 w-4" />
                  </button>

                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={chatQuestion}
                    onChange={(event) => setChatQuestion(event.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder="Ask anything about your documents..."
                    disabled={
                      chatSending || historyLoading || Boolean(deletingChatId)
                    }
                    className="dp-scroll max-h-36 min-h-[36px] min-w-0 flex-1 resize-none bg-transparent py-2 text-sm leading-5 text-ink placeholder:text-ink-muted outline-none disabled:opacity-50"
                  />

                  {chatSending ? (
                    <Button
                      type="button"
                      variant="danger-soft"
                      size="sm"
                      onClick={handleStopGeneration}
                      className="h-9 rounded-xl px-3.5"
                    >
                      <IconStop className="h-3.5 w-3.5" />
                      <span>Stop</span>
                    </Button>
                  ) : (
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={
                        historyLoading ||
                        Boolean(deletingChatId) ||
                        !chatQuestion.trim()
                      }
                      className="h-9 rounded-xl px-3.5"
                    >
                      <IconSend className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Send</span>
                    </Button>
                  )}
                </form>

                <p className="text-center text-[11px] text-ink-muted">
                  Enter to send · Shift+Enter for newline · Answers cite your
                  uploaded workspace PDFs
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Accessible Modals (replacing browser alert/confirm/prompt) */}
      <ConfirmDialog
        open={Boolean(docPendingDelete)}
        onClose={() => setDocPendingDelete(null)}
        onConfirm={confirmDeleteDocument}
        loading={
          docPendingDelete ? Boolean(deletingIds[docPendingDelete._id]) : false
        }
        title="Delete document?"
        description={
          docPendingDelete
            ? `Are you sure you want to delete "${docPendingDelete.name}"? This will also remove its indexed vectors from search.`
            : ""
        }
        confirmLabel="Delete document"
      />

      <RenameDialog
        open={Boolean(chatPendingRename)}
        onClose={() => setChatPendingRename(null)}
        onSubmit={submitRenameChat}
        initialValue={chatPendingRename?.title || "New Chat"}
        loading={
          chatPendingRename
            ? renamingChatId === chatPendingRename._id
            : false
        }
      />

      <ConfirmDialog
        open={Boolean(chatPendingDelete)}
        onClose={() => setChatPendingDelete(null)}
        onConfirm={confirmDeleteChat}
        loading={
          chatPendingDelete
            ? deletingChatId === chatPendingDelete._id
            : false
        }
        title="Delete conversation?"
        description={
          chatPendingDelete
            ? `Are you sure you want to delete "${chatPendingDelete.title || "New Chat"}"? All messages in this conversation will be permanently removed.`
            : ""
        }
        confirmLabel="Delete conversation"
      />

      {/* Document Preview Slide-Over Drawer */}
      <DocumentPreviewDrawer
        previewTarget={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />

      {/* Workspace Rename & Delete Modals */}
      <RenameDialog
        open={workspaceRenameOpen}
        onClose={() => setWorkspaceRenameOpen(false)}
        onSubmit={handleRenameWorkspace}
        initialValue={workspace?.name || ""}
        title="Rename workspace"
        label="Workspace name"
        placeholder="e.g. API Architecture Docs"
        emptyError="Workspace name cannot be empty."
        submitLabel="Save name"
        maxLength={100}
        loading={workspaceRenaming}
      />

      <ConfirmDialog
        open={workspaceDeleteOpen}
        onClose={() => setWorkspaceDeleteOpen(false)}
        onConfirm={handleDeleteWorkspace}
        loading={workspaceDeleting}
        title={
          workspace?.isDeleting
            ? "Retry workspace deletion?"
            : "Delete workspace?"
        }
        description={`Permanently delete "${workspace?.name || "this workspace"}"? This will remove all uploaded documents, indexed Pinecone vectors, and chat conversations in this workspace. Historical token usage records are retained as "Deleted workspace". This action cannot be undone.`}
        confirmLabel={
          workspaceDeleting
            ? "Deleting..."
            : workspace?.isDeleting
              ? "Retry delete"
              : "Delete workspace"
        }
      />
    </div>
  );
}

export default WorkspacePage;
