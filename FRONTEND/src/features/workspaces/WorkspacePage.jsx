
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import api from "../../services/api.js";

function WorkspacePage() {
  const { workspaceId } = useParams();

  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [documents, setDocuments] = useState([]);
  const [documentsLoading, setDocumentsLoading] = useState(true);
  const [documentsError, setDocumentsError] = useState("");

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadSuccess, setUploadSuccess] = useState("");

  const [retryingIds, setRetryingIds] = useState({});
  const [retryError, setRetryError] = useState("");
  const [retrySuccess, setRetrySuccess] = useState("");
  const retryingRef = useRef(new Set());

  const [deletingIds, setDeletingIds] = useState({});
  const [deleteError, setDeleteError] = useState("");
  const [deleteSuccess, setDeleteSuccess] = useState("");

  // AI Chat state
  const [chatQuestion, setChatQuestion] = useState("");
  const [chatMessages, setChatMessages] = useState([]);
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState("");

  // Multi-chat state
  const [activeChatId, setActiveChatId] = useState(null);
  const [workspaceChats, setWorkspaceChats] = useState([]);
  const [chatsLoading, setChatsLoading] = useState(true);
  const [chatsError, setChatsError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyCursor, setHistoryCursor] = useState(null);

  // Rename chat state
  const [renamingChatId, setRenamingChatId] = useState(null);

  // Delete chat state
  const [deletingChatId, setDeletingChatId] = useState(null);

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
      } catch (error) {
        if (!silent) {
          setChatsError(
            error.response?.data?.message ||
              "Failed to load conversations.",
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

        const savedChatExists = chats.some(
          (chat) => chat._id === savedChatId,
        );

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

        const {
          chat,
          messages,
          hasMore,
          nextCursor,
        } = historyResponse.data;

        setActiveChatId(chat._id);
        setChatMessages(messages || []);
        setHistoryHasMore(Boolean(hasMore));
        setHistoryCursor(nextCursor || null);
      } catch (error) {
        if (cancelled) return;

        setChatsError(
          error.response?.data?.message ||
            "Failed to restore conversations.",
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

        const response = await api.get(
          `/workspaces/${workspaceId}`,
        );

        setWorkspace(response.data.workspace);
      } catch (error) {
        setError(
          error.response?.data?.message ||
            "Failed to load workspace",
        );
      } finally {
        setLoading(false);
      }
    };

    fetchWorkspace();
  }, [workspaceId]);

  // Fetch workspace documents
  const fetchDocuments = useCallback(
    async (silent = false) => {
      try {
        if (!silent) {
          setDocumentsLoading(true);
          setDocumentsError("");
        }

        const response = await api.get(
          `/documents/${workspaceId}`,
        );

        setDocuments(response.data.documents);
      } catch (error) {
        if (!silent) {
          setDocumentsError(
            error.response?.data?.message ||
              "Failed to load documents",
          );
        }
      } finally {
        if (!silent) {
          setDocumentsLoading(false);
        }
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  // Refresh documents while indexing
  useEffect(() => {
    const isIndexing = documents.some(
      (document) =>
        document.embeddingStatus === "pending" ||
        document.embeddingStatus === "processing",
    );

    if (!isIndexing) return;

    const intervalId = setInterval(() => {
      fetchDocuments(true);
    }, 3000);

    return () => clearInterval(intervalId);
  }, [documents, fetchDocuments]);

  // PDF upload
  const handleUpload = async (event) => {
    event.preventDefault();

    if (!selectedFile) {
      setUploadError("Please select a PDF file.");
      return;
    }

    if (selectedFile.type !== "application/pdf") {
      setUploadError("Only PDF files are allowed.");
      return;
    }

    setUploading(true);
    setUploadError("");
    setUploadSuccess("");

    try {
      const formData = new FormData();
      formData.append("document", selectedFile);

      await api.post(`/documents/${workspaceId}`, formData);

      setUploadSuccess("PDF uploaded successfully!");
      setSelectedFile(null);
      event.target.reset();

      await fetchDocuments();
    } catch (error) {
      setUploadError(
        error.response?.data?.message ||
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
      const response = await api.post(
        `/documents/${documentId}/retry`,
      );

      const updatedDocument = response.data?.document;

      if (updatedDocument) {
        setDocuments((prev) =>
          prev.map((doc) =>
            doc._id === documentId
              ? {
                  ...doc,
                  embeddingStatus:
                    updatedDocument.embeddingStatus,
                }
              : doc,
          ),
        );
      }

      setRetrySuccess(
        response.data?.message ||
          "Document indexing retry queued.",
      );

      await fetchDocuments(true);
    } catch (error) {
      setRetryError(
        error.response?.data?.message ||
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
      const response = await api.delete(
        `/documents/${documentId}`,
      );

      setDocuments((prev) =>
        prev.filter(
          (document) => document._id !== documentId,
        ),
      );

      setDeleteSuccess(
        response.data?.message ||
          "Document deleted successfully.",
      );
    } catch (error) {
      setDeleteError(
        error.response?.data?.message ||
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
    if (chatSending || deletingChatId) return;

    setActiveChatId(null);
    setChatMessages([]);
    setChatQuestion("");
    setChatError("");
    setHistoryHasMore(false);
    setHistoryCursor(null);

    localStorage.removeItem(
      `devpilot-active-chat-${workspaceId}`,
    );
  };

  // Open selected conversation
  const handleSelectChat = async (chatId) => {
    if (
      !chatId ||
      chatId === activeChatId ||
      chatSending ||
      historyLoading ||
      deletingChatId
    ) {
      return;
    }

    setHistoryLoading(true);
    setChatError("");
    setChatMessages([]);
    setHistoryHasMore(false);
    setHistoryCursor(null);

    try {
      const response = await api.get(
        `/ai/chats/${chatId}/messages?limit=20`,
      );

      const {
        chat,
        messages,
        hasMore,
        nextCursor,
      } = response.data;

      setActiveChatId(chat._id);
      setChatMessages(messages || []);
      setHistoryHasMore(Boolean(hasMore));
      setHistoryCursor(nextCursor || null);

      localStorage.setItem(
        `devpilot-active-chat-${workspaceId}`,
        chat._id,
      );
    } catch (error) {
      setChatError(
        error.response?.data?.message ||
          "Failed to load this conversation.",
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
      const response = await api.patch(
        `/ai/chats/${chat._id}`,
        {
          title: trimmedTitle,
        },
      );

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
    } catch (error) {
      window.alert(
        error.response?.data?.message ||
          "Failed to rename conversation.",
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

      // Remove deleted conversation from sidebar
      setWorkspaceChats((previousChats) =>
        previousChats.filter(
          (item) => item._id !== chat._id,
        ),
      );

      // If deleted conversation was active, clear chat view
      if (activeChatId === chat._id) {
        setActiveChatId(null);
        setChatMessages([]);
        setChatQuestion("");
        setHistoryHasMore(false);
        setHistoryCursor(null);

        localStorage.removeItem(
          `devpilot-active-chat-${workspaceId}`,
        );
      }

      setDeleteSuccess("");
    } catch (error) {
      setChatsError(
        error.response?.data?.message ||
          "Failed to delete conversation. Please try again.",
      );
    } finally {
      setDeletingChatId(null);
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

      const {
        messages,
        hasMore,
        nextCursor,
      } = response.data;

      const olderMessages = messages || [];

      setChatMessages((prev) => {
        const existingIds = new Set(
          prev.map((message) => message._id).filter(Boolean),
        );

        const uniqueOlderMessages = olderMessages.filter(
          (message) =>
            !message._id || !existingIds.has(message._id),
        );

        return [...uniqueOlderMessages, ...prev];
      });

      setHistoryHasMore(Boolean(hasMore));
      setHistoryCursor(nextCursor || null);
    } catch (error) {
      setChatError(
        error.response?.data?.message ||
          "Failed to load older messages. Please try again.",
      );
    } finally {
      setLoadingOlder(false);
    }
  };

  // Submit question to AI assistant (used by both form submit and failed-message retry)
  const handleSubmitChatQuestion = async (question, retryClientId = null) => {
    const trimmedQuestion = question.trim();

    if (!trimmedQuestion || chatSending || historyLoading || deletingChatId) {
      return;
    }

    setChatError("");
    setChatSending(true);

    if (!retryClientId) {
      setChatQuestion("");
    }

    const clientMessageId = `local-${Date.now()}-${Math.random()}`;

    // Optimistically display user message (replacing failed entry on retry)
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
      ];
    });

    try {
      const payload = {
        question: trimmedQuestion,
        workspaceId,
      };

      if (activeChatId) {
        payload.chatId = activeChatId;
      }

      const response = await api.post("/ai/ask", payload);

      const result = response.data;

      if (result.chatId) {
        const isCreatingNewChat = !activeChatId;

        setActiveChatId(result.chatId);

        localStorage.setItem(
          `devpilot-active-chat-${workspaceId}`,
          result.chatId,
        );

        if (isCreatingNewChat && result.chatTitle) {
          const nowIso = new Date().toISOString();

          setWorkspaceChats((previousChats) => {
            if (previousChats.some((item) => item._id === result.chatId)) {
              return previousChats;
            }

            return [
              {
                _id: result.chatId,
                title: result.chatTitle,
                workspace: workspaceId,
                createdAt: nowIso,
                updatedAt: nowIso,
                lastMessageAt: nowIso,
              },
              ...previousChats,
            ];
          });
        }

        await fetchWorkspaceChats(true);
      }

      setChatMessages((prev) => [
        ...prev,
        {
          clientId: `assistant-${clientMessageId}`,
          role: "assistant",
          content: result.answer,
          sources: result.sources || [],
        },
      ]);
    } catch (error) {
      setChatMessages((prev) =>
        prev.map((msg) =>
          msg.clientId === clientMessageId
            ? { ...msg, failed: true }
            : msg,
        ),
      );

      setChatError(
        error.response?.data?.message ||
          "Failed to generate an answer. Please try again.",
      );
    } finally {
      setChatSending(false);
    }
  };

  // Ask AI
  const handleAskAI = async (event) => {
    event.preventDefault();
    await handleSubmitChatQuestion(chatQuestion);
  };

  if (loading) {
    return (
      <p className="text-zinc-400">
        Loading workspace...
      </p>
    );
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
    <div className="mx-auto max-w-5xl space-y-6">
      <Link
        to="/"
        className="text-sm text-violet-400 hover:text-violet-300"
      >
        ← Back to workspaces
      </Link>

      {/* Workspace details */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8">
        <p className="mb-2 text-sm text-violet-400">
          WORKSPACE
        </p>

        <h1 className="text-3xl font-bold text-white">
          {workspace.name}
        </h1>

        <p className="mt-3 text-zinc-400">
          {workspace.description ||
            "No description provided."}
        </p>
      </section>

      {/* Upload document */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
        <h2 className="text-xl font-semibold text-white">
          Upload project documentation
        </h2>

        <p className="mt-2 text-sm text-zinc-400">
          Upload a PDF containing your project notes or technical
          documentation. Maximum size: 5 MB.
        </p>

        <form
          onSubmit={handleUpload}
          className="mt-5 space-y-4"
        >
          <input
            type="file"
            accept=".pdf,application/pdf"
            onChange={(event) => {
              setSelectedFile(
                event.target.files?.[0] || null,
              );
              setUploadError("");
              setUploadSuccess("");
            }}
            className="block w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-zinc-300 file:mr-4 file:rounded-lg file:border-0 file:bg-violet-600 file:px-4 file:py-2 file:font-medium file:text-white hover:file:bg-violet-500"
          />

          {selectedFile && (
            <p className="text-sm text-zinc-400">
              Selected: {selectedFile.name}
            </p>
          )}

          {uploadError && (
            <p className="text-sm text-red-400">
              {uploadError}
            </p>
          )}

          {uploadSuccess && (
            <p className="text-sm text-green-400">
              {uploadSuccess}
            </p>
          )}

          <button
            type="submit"
            disabled={uploading || !selectedFile}
            className="rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? "Uploading..." : "Upload PDF"}
          </button>
        </form>
      </section>

      {/* Uploaded documents */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-white">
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
          <p className="mt-4 text-sm text-red-400">
            {retryError}
          </p>
        )}

        {retrySuccess && (
          <p className="mt-4 text-sm text-green-400">
            {retrySuccess}
          </p>
        )}

        {deleteError && (
          <p className="mt-4 text-sm text-red-400">
            {deleteError}
          </p>
        )}

        {deleteSuccess && (
          <p className="mt-4 text-sm text-green-400">
            {deleteSuccess}
          </p>
        )}

        {documentsLoading && (
          <p className="mt-5 text-sm text-zinc-400">
            Loading documents...
          </p>
        )}

        {!documentsLoading && documentsError && (
          <div className="mt-5">
            <p className="text-sm text-red-400">
              {documentsError}
            </p>

            <button
              type="button"
              onClick={() => fetchDocuments()}
              className="mt-2 text-sm text-violet-400"
            >
              Try again
            </button>
          </div>
        )}

        {!documentsLoading &&
          !documentsError &&
          documents.length === 0 && (
            <p className="mt-5 rounded-xl border border-dashed border-zinc-700 p-6 text-center text-sm text-zinc-400">
              No documents uploaded yet. Upload your first PDF above.
            </p>
          )}

        {!documentsLoading &&
          !documentsError &&
          documents.length > 0 && (
            <div className="mt-5 space-y-3">
              {documents.map((document) => (
                <div
                  key={document._id}
                  className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-violet-500/10 text-sm font-bold text-violet-400">
                    PDF
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-white">
                      {document.name}
                    </p>

                    <p className="mt-1 text-xs text-zinc-500">
                      Uploaded{" "}
                      {new Date(
                        document.createdAt,
                      ).toLocaleDateString()}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {document.embeddingStatus === "failed" && (
                      <button
                        type="button"
                        onClick={() =>
                          handleRetry(document._id)
                        }
                        disabled={Boolean(
                          retryingIds[document._id],
                        )}
                        className="rounded-lg border border-violet-500/30 bg-violet-600/15 px-3 py-1 text-xs font-medium text-violet-300 transition hover:bg-violet-600/25 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {retryingIds[document._id]
                          ? "Retrying..."
                          : "Retry"}
                      </button>
                    )}

                    <span
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        document.embeddingStatus === "completed"
                          ? "bg-green-500/10 text-green-400"
                          : document.embeddingStatus === "processing"
                            ? "bg-blue-500/10 text-blue-400"
                            : document.embeddingStatus === "failed"
                              ? "bg-red-500/10 text-red-400"
                              : "bg-yellow-500/10 text-yellow-400"
                      }`}
                    >
                      {document.embeddingStatus || "pending"}
                    </span>

                    <button
                      type="button"
                      onClick={() =>
                        handleDelete(
                          document._id,
                          document.name,
                        )
                      }
                      disabled={Boolean(
                        deletingIds[document._id],
                      )}
                      className="rounded-lg border border-red-500/30 bg-red-600/10 px-3 py-1 text-xs font-medium text-red-400 transition hover:bg-red-600/20 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {deletingIds[document._id]
                        ? "Deleting..."
                        : "Delete"}
                    </button>
                  </div>
                </div>
              ))}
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
              disabled={chatSending || Boolean(deletingChatId)}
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
              <p className="mt-3 text-xs text-red-400">
                {chatsError}
              </p>
            )}

            {chatsLoading && (
              <p className="mt-3 text-sm text-zinc-500">
                Loading chats...
              </p>
            )}

            {!chatsLoading &&
              !chatsError &&
              workspaceChats.length === 0 && (
                <p className="mt-3 rounded-lg border border-dashed border-zinc-700 p-3 text-xs text-zinc-500">
                  No saved conversations yet. Ask your first
                  question to create one.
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
                    onClick={() =>
                      handleSelectChat(chat._id)
                    }
                    disabled={
                      chatSending ||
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
                        ? new Date(
                            chat.lastMessageAt,
                          ).toLocaleDateString()
                        : new Date(
                            chat.createdAt,
                          ).toLocaleDateString()}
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
                    {renamingChatId === chat._id
                      ? "..."
                      : "✏️"}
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
                    {deletingChatId === chat._id
                      ? "..."
                      : "🗑️"}
                  </button>
                </div>
              ))}
            </div>
          </aside>

          {/* Active conversation */}
          <div className="min-w-0 flex-1 border-t border-zinc-800 pt-5 md:border-l md:border-t-0 md:pl-6 md:pt-0">
            <h2 className="text-xl font-semibold text-white">
              AI project assistant
            </h2>

            <p className="mt-2 text-sm text-zinc-400">
              Ask questions about your uploaded project documents.
              Follow-up questions stay within this conversation.
            </p>

            {/* Chat messages */}
            <div className="mt-6 space-y-4">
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

              {chatMessages.length === 0 &&
                !historyLoading && (
                  <div className="rounded-xl border border-dashed border-zinc-700 p-6 text-center">
                    <p className="text-zinc-300">
                      Start a conversation with your documents.
                    </p>

                    <p className="mt-2 text-sm text-zinc-500">
                      Example: What is the main purpose of this document?
                    </p>
                  </div>
                )}

              {chatMessages.map((message, index) => (
                <div
                  key={
                    message._id ||
                    message.clientId ||
                    index
                  }
                  className={`rounded-xl p-4 ${
                    message.role === "user"
                      ? "ml-8 border border-violet-500/20 bg-violet-600/15"
                      : "mr-8 border border-zinc-800 bg-zinc-950"
                  }`}
                >
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-violet-400">
                    {message.role === "user"
                      ? "You"
                      : "DevPilot AI"}
                  </p>

                  <p className="whitespace-pre-wrap text-sm leading-6 text-zinc-200">
                    {message.content}
                  </p>

                  {message.role === "user" && message.failed && (
                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-red-500/20 pt-2">
                      <span className="text-xs text-red-400">
                        Message failed to get an AI response.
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

                  {/* Sources */}
                  {message.role === "assistant" &&
                    message.sources?.length > 0 && (
                      <div className="mt-4 border-t border-zinc-800 pt-3">
                        <p className="mb-3 text-xs font-semibold text-zinc-400">
                          Sources
                        </p>

                        <div className="space-y-2">
                          {message.sources.map((source) => (
                            <div
                              key={`${source.documentId}-${source.chunkIndex}`}
                              className="rounded-lg border border-zinc-800 bg-zinc-900 p-3"
                            >
                              <p className="text-xs font-semibold text-violet-300">
                                [Source {source.sourceNumber}]
                              </p>

                              <p className="mt-2 break-words text-sm text-zinc-200">
                                {source.documentName ||
                                  "Unknown document"}
                              </p>

                              <p className="mt-1 text-xs text-zinc-500">
                                Chunk {source.chunkIndex}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              ))}

              {chatSending && (
                <div className="mr-8 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                  <p className="text-sm text-violet-300">
                    DevPilot AI is thinking...
                  </p>
                </div>
              )}
            </div>

            {chatError && (
              <p className="mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
                {chatError}
              </p>
            )}

            {/* Question input */}
            <form
              onSubmit={handleAskAI}
              className="mt-6 flex gap-3"
            >
              <input
                type="text"
                value={chatQuestion}
                onChange={(event) =>
                  setChatQuestion(event.target.value)
                }
                placeholder="Ask something about your documents..."
                disabled={chatSending || historyLoading || Boolean(deletingChatId)}
                className="min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white outline-none transition focus:border-violet-500 disabled:opacity-50"
              />

              <button
                type="submit"
                disabled={
                  chatSending ||
                  historyLoading ||
                  Boolean(deletingChatId) ||
                  !chatQuestion.trim()
                }
                className="rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {chatSending ? "Asking..." : "Send"}
              </button>
            </form>
          </div>
        </div>
      </section>
    </div>
  );
}

export default WorkspacePage;
