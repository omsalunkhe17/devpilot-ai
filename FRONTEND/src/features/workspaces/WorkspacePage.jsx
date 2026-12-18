import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api from "../../services/api.js";
import { streamAskQuestion } from "../../services/chatStream.js";
import DocumentPreviewDrawer from "../../components/DocumentPreviewDrawer.jsx";

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const MAX_BULK_FILES = 5;

const formatFileSize = (bytes = 0) => {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const getStageBadge = (document) => {
  const stage = document.processingStage || document.embeddingStatus || "queued";

  switch (stage) {
    case "completed":
      return {
        label: "Completed",
        classes: "bg-green-500/10 text-green-400",
        isActive: false,
      };
    case "indexing":
      return {
        label: "Indexing vectors...",
        classes: "bg-indigo-500/10 text-indigo-300",
        isActive: true,
      };
    case "processing":
      return {
        label: "Processing embeddings...",
        classes: "bg-blue-500/10 text-blue-400",
        isActive: true,
      };
    case "failed":
      return {
        label: "Failed",
        classes: "bg-red-500/10 text-red-400",
        isActive: false,
      };
    case "queued":
    case "pending":
    default:
      return {
        label: "Queued",
        classes: "bg-yellow-500/10 text-yellow-400",
        isActive: true,
      };
  }
};

function WorkspacePage() {
  const { workspaceId } = useParams();

  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [documents, setDocuments] = useState([]);
  const [documentsLoading, setDocumentsLoading] = useState(true);
  const [documentsError, setDocumentsError] = useState("");

  const [selectedFiles, setSelectedFiles] = useState([]);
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

  // Polling refs for adaptive non-overlapping document refresh
  const pollingInFlightRef = useRef(false);
  const pollAttemptRef = useRef(0);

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

  // Streaming & scroll isolation refs
  const streamAbortRef = useRef(null);
  const activeViewKeyRef = useRef("new");
  const messagesScrollRef = useRef(null);
  const isNearBottomRef = useRef(true);

  useEffect(() => {
    activeViewKeyRef.current = activeChatId || "new";
    setExportMenuOpen(false);
  }, [activeChatId]);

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

  const fetchWorkspaceSuggestions = useCallback(async () => {
    try {
      const response = await api.get(
        `/ai/workspaces/${workspaceId}/suggestions`,
      );
      setWorkspaceSuggestions(response.data.suggestions || []);
    } catch {
      setWorkspaceSuggestions([]);
    }
  }, [workspaceId]);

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

  useEffect(() => {
    if (completedDocCount > 0) {
      fetchWorkspaceSuggestions();
    } else {
      setWorkspaceSuggestions([]);
    }
  }, [completedDocCount, fetchWorkspaceSuggestions]);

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
      event.target.reset();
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

  // Delete document
  const handleDelete = async (documentId, documentName) => {
    const confirmed = window.confirm(
      `Are you sure you want to delete "${documentName}"? This will also remove its indexed vectors.`,
    );

    if (!confirmed) return;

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
    } catch (err) {
      setDeleteError(
        err.response?.data?.message ||
          "Failed to delete document. Please try again.",
      );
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

    setActiveChatId(null);
    setChatMessages([]);
    setChatQuestion("");
    setChatError("");
    setStreamingStatus("");
    setSuggestions([]);
    setSuggestionsDismissed(false);
    setHistoryHasMore(false);
    setHistoryCursor(null);
    isNearBottomRef.current = true;

    localStorage.removeItem(`devpilot-active-chat-${workspaceId}`);
  };

  // Open selected conversation
  const handleSelectChat = async (chatId) => {
    if (!chatId || chatId === activeChatId || historyLoading || deletingChatId) {
      return;
    }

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

  // Rename conversation
  const handleRenameChat = async (chat) => {
    if (renamingChatId || chatSending || deletingChatId) return;

    const newTitle = window.prompt(
      "Enter new conversation title:",
      chat.title || "New Chat",
    );

    if (newTitle === null) return;

    const trimmedTitle = newTitle.trim();

    if (!trimmedTitle) {
      window.alert("Chat title cannot be empty.");
      return;
    }

    if (trimmedTitle.length > 80) {
      window.alert("Chat title cannot exceed 80 characters.");
      return;
    }

    if (trimmedTitle === chat.title) return;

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
    } catch (err) {
      window.alert(
        err.response?.data?.message || "Failed to rename conversation.",
      );
    } finally {
      setRenamingChatId(null);
    }
  };

  // Delete conversation
  const handleDeleteChat = async (chat) => {
    if (
      deletingChatId ||
      chatSending ||
      renamingChatId ||
      historyLoading
    ) {
      return;
    }

    const confirmed = window.confirm(
      `Are you sure you want to delete "${chat.title || "New Chat"}"? This will permanently delete its conversation and messages.`,
    );

    if (!confirmed) return;

    setDeletingChatId(chat._id);
    setChatsError("");
    setChatError("");

    try {
      await api.delete(`/ai/chats/${chat._id}`);

      setWorkspaceChats((previousChats) =>
        previousChats.filter((item) => item._id !== chat._id),
      );

      if (activeChatId === chat._id) {
        setActiveChatId(null);
        setChatMessages([]);
        setChatQuestion("");
        setSuggestions([]);
        setHistoryHasMore(false);
        setHistoryCursor(null);

        localStorage.removeItem(`devpilot-active-chat-${workspaceId}`);
      }
    } catch (err) {
      setChatsError(
        err.response?.data?.message ||
          "Failed to delete conversation. Please try again.",
      );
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
    event.preventDefault();
    await handleSubmitChatQuestion(chatQuestion);
  };

  const activeChat = workspaceChats.find((c) => c._id === activeChatId);
  const displayedSuggestions = suggestionsDismissed
    ? []
    : chatMessages.length === 0 && !activeChatId
      ? workspaceSuggestions
      : suggestions;

  if (loading) {
    return <p className="text-zinc-400">Loading workspace...</p>;
  }

  if (error) {
    return (
      <div>
        <p className="text-red-400">{error}</p>
        <Link to="/" className="text-violet-400">
          Back to workspaces
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Link to="/" className="text-sm text-violet-400 hover:text-violet-300">
        ← Back to workspaces
      </Link>

      {/* Workspace details */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:p-8">
        <p className="mb-2 text-xs font-medium uppercase tracking-widest text-violet-400">
          Workspace
        </p>

        <h1 className="text-2xl font-bold text-white sm:text-3xl">
          {workspace.name}
        </h1>

        <p className="mt-2 text-sm text-zinc-400">
          {workspace.description || "No description provided."}
        </p>
      </section>

      {/* Upload document (single or bulk up to 5 PDFs) */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
        <h2 className="text-lg font-semibold text-white">
          Upload project documentation
        </h2>

        <p className="mt-1 text-sm text-zinc-400">
          Select up to {MAX_BULK_FILES} PDFs (max 5 MB each) containing your
          project documentation.
        </p>

        <form onSubmit={handleUpload} className="mt-4 space-y-4">
          <input
            type="file"
            accept=".pdf,application/pdf"
            multiple
            onChange={(event) => {
              const files = Array.from(event.target.files || []);
              setSelectedFiles(files);
              setUploadError("");
              setUploadSuccess("");
              setBulkUploadFailures([]);
            }}
            className="block w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-zinc-300 file:mr-4 file:rounded-lg file:border-0 file:bg-violet-600 file:px-4 file:py-2 file:font-medium file:text-white hover:file:bg-violet-500"
          />

          {selectedFiles.length > 0 && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
              <p className="font-medium text-zinc-300">
                Selected ({selectedFiles.length}):
              </p>
              <ul className="mt-1.5 space-y-1">
                {selectedFiles.map((file, idx) => (
                  <li key={`${file.name}-${idx}`} className="truncate">
                    {file.name} · {formatFileSize(file.size)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {uploadError && <p className="text-sm text-red-400">{uploadError}</p>}

          {uploadSuccess && (
            <p className="text-sm text-green-400">{uploadSuccess}</p>
          )}

          {bulkUploadFailures.length > 0 && (
            <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-300">
              <p className="font-semibold">Some files could not be uploaded:</p>
              <ul className="mt-1.5 space-y-1">
                {bulkUploadFailures.map((item, idx) => (
                  <li key={`${item.fileName}-${idx}`}>
                    <strong>{item.fileName}:</strong> {item.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <button
            type="submit"
            disabled={uploading || selectedFiles.length === 0}
            className="rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading
              ? "Uploading..."
              : selectedFiles.length > 1
                ? `Upload ${selectedFiles.length} PDFs`
                : "Upload PDF"}
          </button>
        </form>
      </section>

      {/* Uploaded documents */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Project documents
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              PDFs uploaded to this workspace.
            </p>
          </div>

          <button
            type="button"
            onClick={() => fetchDocuments()}
            disabled={documentsLoading}
            className="text-sm text-violet-400 hover:text-violet-300 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>

        {retryError && (
          <p className="mt-4 text-sm text-red-400">{retryError}</p>
        )}
        {retrySuccess && (
          <p className="mt-4 text-sm text-green-400">{retrySuccess}</p>
        )}
        {deleteError && (
          <p className="mt-4 text-sm text-red-400">{deleteError}</p>
        )}
        {deleteSuccess && (
          <p className="mt-4 text-sm text-green-400">{deleteSuccess}</p>
        )}

        {documentsLoading && (
          <p className="mt-5 text-sm text-zinc-400">Loading documents...</p>
        )}

        {!documentsLoading && documentsError && (
          <div className="mt-5">
            <p className="text-sm text-red-400">{documentsError}</p>
            <button
              type="button"
              onClick={() => fetchDocuments()}
              className="mt-2 text-sm text-violet-400"
            >
              Try again
            </button>
          </div>
        )}

        {!documentsLoading && !documentsError && documents.length === 0 && (
          <p className="mt-5 rounded-xl border border-dashed border-zinc-700 p-6 text-center text-sm text-zinc-400">
            No documents uploaded yet. Upload your first PDF above.
          </p>
        )}

        {!documentsLoading && !documentsError && documents.length > 0 && (
          <div className="mt-5 space-y-3">
            {documents.map((document) => {
              const badge = getStageBadge(document);

              return (
                <div
                  key={document._id}
                  className="rounded-xl border border-zinc-800 bg-zinc-950 p-4"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-violet-500/10 text-xs font-bold text-violet-400">
                      PDF
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-white">
                        {document.name}
                      </p>

                      <p className="mt-1 text-xs text-zinc-500">
                        {document.fileSize > 0 &&
                          `${formatFileSize(document.fileSize)} · `}
                        {document.totalPages > 0 &&
                          `${document.totalPages} ${document.totalPages === 1 ? "page" : "pages"} · `}
                        Uploaded{" "}
                        {new Date(document.createdAt).toLocaleDateString()}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {document.embeddingStatus === "completed" && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewTarget({
                              documentId: document._id,
                              documentName: document.name,
                            })
                          }
                          className="rounded-lg border border-zinc-700 px-3 py-1 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
                        >
                          Preview
                        </button>
                      )}

                      {document.embeddingStatus === "failed" && (
                        <button
                          type="button"
                          onClick={() => handleRetry(document._id)}
                          disabled={Boolean(retryingIds[document._id])}
                          className="rounded-lg border border-violet-500/30 bg-violet-600/15 px-3 py-1 text-xs font-medium text-violet-300 transition hover:bg-violet-600/25 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {retryingIds[document._id] ? "Retrying..." : "Retry"}
                        </button>
                      )}

                      <span
                        className={`rounded-full px-3 py-1 text-xs font-medium ${badge.classes}`}
                      >
                        {badge.label}
                      </span>

                      <button
                        type="button"
                        onClick={() =>
                          handleDelete(document._id, document.name)
                        }
                        disabled={Boolean(deletingIds[document._id])}
                        className="rounded-lg border border-red-500/30 bg-red-600/10 px-3 py-1 text-xs font-medium text-red-400 transition hover:bg-red-600/20 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {deletingIds[document._id] ? "Deleting..." : "Delete"}
                      </button>
                    </div>
                  </div>

                  {badge.isActive && (
                    <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-zinc-800">
                      <div className="h-full w-1/2 animate-pulse rounded-full bg-violet-500/80" />
                    </div>
                  )}

                  {document.embeddingStatus === "failed" &&
                    document.processingError && (
                      <p className="mt-3 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                        {document.processingError}
                      </p>
                    )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* AI Chat and multi-chat sidebar */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 sm:p-6">
        <div className="flex flex-col gap-5 md:flex-row">
          {/* Conversation sidebar */}
          <aside className="w-full shrink-0 md:w-64">
            <button
              type="button"
              onClick={handleNewChat}
              disabled={Boolean(deletingChatId)}
              className="w-full rounded-xl bg-violet-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              + New chat
            </button>

            <div className="mt-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-300">
                Conversations
              </h3>

              <button
                type="button"
                onClick={() => fetchWorkspaceChats()}
                disabled={chatsLoading || Boolean(deletingChatId)}
                className="text-xs text-violet-400 hover:text-violet-300 disabled:opacity-50"
              >
                Refresh
              </button>
            </div>

            {chatsError && (
              <p className="mt-3 text-xs text-red-400">{chatsError}</p>
            )}

            {chatsLoading && (
              <p className="mt-3 text-sm text-zinc-500">Loading chats...</p>
            )}

            {!chatsLoading && !chatsError && workspaceChats.length === 0 && (
              <p className="mt-3 rounded-lg border border-dashed border-zinc-700 p-3 text-xs text-zinc-500">
                No saved conversations yet. Ask your first question to create
                one.
              </p>
            )}

            <div className="mt-3 max-h-96 space-y-2 overflow-y-auto">
              {workspaceChats.map((chat) => (
                <div
                  key={chat._id}
                  className={`flex items-center gap-1 rounded-xl border p-2 transition ${
                    activeChatId === chat._id
                      ? "border-violet-500/40 bg-violet-600/15"
                      : "border-zinc-800 bg-zinc-950 hover:border-zinc-700"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectChat(chat._id)}
                    disabled={
                      historyLoading ||
                      Boolean(renamingChatId) ||
                      Boolean(deletingChatId)
                    }
                    className="min-w-0 flex-1 px-2 py-2 text-left disabled:opacity-50"
                  >
                    <span
                      title={chat.title || "New Chat"}
                      className="block truncate text-sm font-medium text-zinc-200"
                    >
                      {chat.title || "New Chat"}
                    </span>

                    <span className="mt-1 block text-xs text-zinc-500">
                      {chat.lastMessageAt
                        ? new Date(chat.lastMessageAt).toLocaleDateString()
                        : new Date(chat.createdAt).toLocaleDateString()}
                    </span>
                  </button>

                  {/* Rename button */}
                  <button
                    type="button"
                    onClick={() => handleRenameChat(chat)}
                    disabled={
                      chatSending ||
                      Boolean(renamingChatId) ||
                      Boolean(deletingChatId)
                    }
                    title="Rename conversation"
                    className="shrink-0 rounded-lg px-2 py-2 text-sm text-zinc-400 transition hover:bg-zinc-800 hover:text-violet-300 disabled:opacity-50"
                  >
                    {renamingChatId === chat._id ? "..." : "✏️"}
                  </button>

                  {/* Delete button */}
                  <button
                    type="button"
                    onClick={() => handleDeleteChat(chat)}
                    disabled={
                      chatSending ||
                      Boolean(renamingChatId) ||
                      Boolean(deletingChatId) ||
                      historyLoading
                    }
                    title="Delete conversation"
                    className="shrink-0 rounded-lg px-2 py-2 text-sm text-zinc-400 transition hover:bg-red-500/10 hover:text-red-400 disabled:opacity-50"
                  >
                    {deletingChatId === chat._id ? "..." : "🗑️"}
                  </button>
                </div>
              ))}
            </div>
          </aside>

          {/* Active conversation */}
          <div className="min-w-0 flex-1 border-t border-zinc-800 pt-5 md:border-l md:border-t-0 md:pl-6 md:pt-0">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">
                  {activeChat?.title || "AI project assistant"}
                </h2>
                <p className="mt-1 text-sm text-zinc-400">
                  Ask questions about your uploaded project documents. Follow-up
                  questions stay within this conversation.
                </p>
              </div>

              {activeChatId && chatMessages.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setExportMenuOpen((prev) => !prev)}
                    disabled={Boolean(exportingFormat)}
                    className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-50"
                  >
                    {exportingFormat
                      ? `Exporting ${exportingFormat.toUpperCase()}...`
                      : "Export ▾"}
                  </button>

                  {exportMenuOpen && (
                    <div className="absolute right-0 z-20 mt-2 w-44 rounded-xl border border-zinc-800 bg-zinc-950 p-1.5 shadow-xl">
                      <button
                        type="button"
                        onClick={() => handleExportChat("md")}
                        className="block w-full rounded-lg px-3 py-2 text-left text-xs text-zinc-200 transition hover:bg-zinc-800"
                      >
                        Markdown (.md)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportChat("pdf")}
                        className="block w-full rounded-lg px-3 py-2 text-left text-xs text-zinc-200 transition hover:bg-zinc-800"
                      >
                        PDF Document (.pdf)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportChat("txt")}
                        className="block w-full rounded-lg px-3 py-2 text-left text-xs text-zinc-200 transition hover:bg-zinc-800"
                      >
                        Plain Text (.txt)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Chat messages scroll container */}
            <div
              ref={messagesScrollRef}
              onScroll={handleMessagesScroll}
              className="mt-5 max-h-[34rem] space-y-4 overflow-y-auto pr-1"
            >
              {historyLoading && (
                <p className="text-sm text-zinc-400">
                  Restoring conversation...
                </p>
              )}

              {!historyLoading && historyHasMore && (
                <button
                  type="button"
                  onClick={loadOlderMessages}
                  disabled={loadingOlder}
                  className="mx-auto block rounded-lg border border-zinc-700 px-4 py-2 text-sm text-violet-300 transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loadingOlder
                    ? "Loading older messages..."
                    : "Load older messages"}
                </button>
              )}

              {chatMessages.length === 0 && !historyLoading && (
                <div className="rounded-xl border border-dashed border-zinc-700 p-6 text-center">
                  <p className="text-zinc-300">
                    Start a conversation with your documents.
                  </p>
                  <p className="mt-2 text-sm text-zinc-500">
                    {completedDocCount > 0
                      ? "Pick a suggested question below or type your own."
                      : "Upload and index a PDF above to ask document-grounded questions."}
                  </p>
                </div>
              )}

              {chatMessages.map((message, index) => (
                <div
                  key={message._id || message.clientId || index}
                  className={`rounded-xl p-4 ${
                    message.role === "user"
                      ? "ml-6 border border-violet-500/20 bg-violet-600/15 sm:ml-10"
                      : "mr-6 border border-zinc-800 bg-zinc-950 sm:mr-10"
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-violet-400">
                      {message.role === "user" ? "You" : "DevPilot AI"}
                    </p>

                    {message.streaming && (
                      <span className="text-xs text-zinc-400">
                        {streamingStatus === "retrieving"
                          ? "Searching documents..."
                          : "Generating..."}
                      </span>
                    )}
                  </div>

                  {message.streaming && !message.content ? (
                    <p className="text-sm text-zinc-400">
                      {streamingStatus === "retrieving"
                        ? "Searching workspace documents..."
                        : "Thinking..."}
                    </p>
                  ) : (
                    <p className="whitespace-pre-wrap text-sm leading-6 text-zinc-200">
                      {message.content}
                      {message.streaming && (
                        <span className="ml-1 inline-block h-4 w-1.5 animate-pulse bg-violet-400 align-middle" />
                      )}
                    </p>
                  )}

                  {message.role === "user" && message.failed && (
                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-red-500/20 pt-2">
                      <span className="text-xs text-red-400">
                        {message.stopped
                          ? "Response stopped."
                          : "Message failed to get an AI response."}
                      </span>

                      <button
                        type="button"
                        onClick={() =>
                          handleSubmitChatQuestion(
                            message.content,
                            message.clientId,
                          )
                        }
                        disabled={chatSending || historyLoading}
                        className="rounded-lg border border-violet-500/30 bg-violet-600/20 px-3 py-1 text-xs font-medium text-violet-300 transition hover:bg-violet-600/30 disabled:opacity-50"
                      >
                        Retry
                      </button>
                    </div>
                  )}

                  {/* Clickable Source Citations */}
                  {message.role === "assistant" &&
                    !message.streaming &&
                    message.sources?.length > 0 && (
                      <div className="mt-4 border-t border-zinc-800 pt-3">
                        <p className="mb-2.5 text-xs font-semibold text-zinc-400">
                          Sources (click to preview)
                        </p>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {message.sources.map((source) => (
                            <button
                              key={`${source.documentId}-${source.chunkIndex}`}
                              type="button"
                              onClick={() => setPreviewTarget(source)}
                              className="rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-left transition hover:border-violet-500/40 hover:bg-zinc-800/80"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-violet-300">
                                  [Source {source.sourceNumber}]
                                </span>

                                <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                                  {Number.isInteger(source.pageNumber) && (
                                    <span>Page {source.pageNumber}</span>
                                  )}
                                  {typeof source.score === "number" && (
                                    <span>
                                      {Math.round(source.score * 100)}% match
                                    </span>
                                  )}
                                </div>
                              </div>

                              <p className="mt-1.5 truncate text-xs font-medium text-zinc-200">
                                {source.documentName || "Unknown document"}
                              </p>

                              {source.snippet && (
                                <p className="mt-1 line-clamp-2 text-xs text-zinc-400">
                                  {source.snippet}
                                </p>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              ))}
            </div>

            {chatError && (
              <p className="mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
                {chatError}
              </p>
            )}

            {/* Suggested questions */}
            {!chatSending &&
              !historyLoading &&
              displayedSuggestions.length > 0 && (
                <div className="mt-4 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-400">
                      Suggested questions
                    </span>
                    <button
                      type="button"
                      onClick={() => setSuggestionsDismissed(true)}
                      aria-label="Dismiss suggestions"
                      className="text-xs text-zinc-500 hover:text-zinc-300"
                    >
                      Dismiss
                    </button>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-2">
                    {displayedSuggestions.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => handleSubmitChatQuestion(suggestion)}
                        className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-left text-xs text-zinc-300 transition hover:border-violet-500/40 hover:bg-violet-600/10 hover:text-white"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              )}

            {/* Question input */}
            <form onSubmit={handleAskAI} className="mt-4 flex gap-3">
              <input
                type="text"
                value={chatQuestion}
                onChange={(event) => setChatQuestion(event.target.value)}
                placeholder="Ask something about your documents..."
                disabled={
                  chatSending || historyLoading || Boolean(deletingChatId)
                }
                className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none transition focus:border-violet-500 disabled:opacity-50"
              />

              {chatSending ? (
                <button
                  type="button"
                  onClick={handleStopGeneration}
                  className="rounded-xl border border-red-500/40 bg-red-500/15 px-5 py-3 text-sm font-semibold text-red-300 transition hover:bg-red-500/25"
                >
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={
                    historyLoading ||
                    Boolean(deletingChatId) ||
                    !chatQuestion.trim()
                  }
                  className="rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Send
                </button>
              )}
            </form>
          </div>
        </div>
      </section>

      <DocumentPreviewDrawer
        previewTarget={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
}

export default WorkspacePage;
