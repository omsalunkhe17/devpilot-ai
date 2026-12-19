import { useState } from "react";
import api from "../../services/api.js";
import { Alert, Button, inputBaseClasses } from "../../components/UI.jsx";
import { IconPlus } from "../../components/Icons.jsx";

function CreateWorkspace({ onWorkspaceCreated, onCancel, compact = false }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!name.trim()) {
      setError("Please enter a workspace name.");
      return;
    }

    try {
      setLoading(true);
      setError("");
      setSuccess("");

      const response = await api.post("/workspaces", {
        name: name.trim(),
        description: description.trim(),
      });

      onWorkspaceCreated(response.data.workspace);

      setName("");
      setDescription("");
      setSuccess("Workspace created successfully!");
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Failed to create workspace. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div
        className={
          compact
            ? "space-y-4"
            : "grid grid-cols-1 gap-5 md:grid-cols-2"
        }
      >
        <div>
          <label
            htmlFor="workspaceName"
            className="mb-1.5 block text-sm font-medium text-ink"
          >
            Workspace name
            <span className="ml-1 text-[#DC2626] dark:text-red-400">*</span>
          </label>

          <input
            id="workspaceName"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. API Architecture Docs"
            maxLength={100}
            required
            autoFocus={compact}
            className={inputBaseClasses}
          />

          <p className="mt-1.5 text-xs text-ink-muted">
            Choose a clear name for this project or knowledge base.
          </p>
        </div>

        <div>
          <label
            htmlFor="workspaceDescription"
            className="mb-1.5 block text-sm font-medium text-ink"
          >
            Description
            <span className="ml-2 text-xs font-normal text-ink-muted">
              Optional
            </span>
          </label>

          <textarea
            id="workspaceDescription"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What documents or topics live in this workspace?"
            rows={compact ? 3 : 2}
            maxLength={500}
            className={`${inputBaseClasses} resize-y`}
          />

          <p className="mt-1.5 text-xs text-ink-muted">
            {description.length}/500 characters
          </p>
        </div>
      </div>

      {error && <Alert variant="error">{error}</Alert>}
      {success && <Alert variant="success">{success}</Alert>}

      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-line pt-4">
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
        )}

        <Button
          type="submit"
          variant="primary"
          loading={loading}
          disabled={!name.trim()}
        >
          {!loading && <IconPlus className="h-4 w-4" />}
          <span>{loading ? "Creating..." : "Create Workspace"}</span>
        </Button>
      </div>
    </form>
  );
}

export default CreateWorkspace;
