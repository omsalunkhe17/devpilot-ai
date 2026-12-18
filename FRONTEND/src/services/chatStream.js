import api from "./api.js";

export const streamAskQuestion = async ({
  question,
  workspaceId,
  chatId,
  signal,
  onEvent,
}) => {
  const baseUrl = (api.defaults.baseURL || "").replace(/\/+$/, "");

  const response = await fetch(`${baseUrl}/ai/ask/stream`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      question,
      workspaceId,
      ...(chatId ? { chatId } : {}),
    }),
    signal,
  });

  const contentType = response.headers.get("content-type") || "";

  if (!response.ok) {
    let errorMessage = "Failed to generate an answer. Please try again.";
    if (contentType.includes("application/json")) {
      const errorData = await response.json().catch(() => null);
      if (errorData?.message) {
        errorMessage = errorData.message;
      }
    }
    const err = new Error(errorMessage);
    err.status = response.status;
    throw err;
  }

  if (!response.body) {
    throw new Error("Streaming response is not supported by this browser.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const processFrame = (frameText) => {
    const lines = frameText.split(/\r?\n/);
    let eventName = "message";
    const dataLines = [];

    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (!dataLines.length) {
      return;
    }

    const rawData = dataLines.join("\n");
    let parsedData = rawData;
    try {
      parsedData = JSON.parse(rawData);
    } catch {
      // Keep raw string if non-JSON payload
    }

    if (typeof onEvent === "function") {
      onEvent(eventName, parsedData);
    }
  };

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || "";

    for (const frame of frames) {
      if (frame.trim()) {
        processFrame(frame);
      }
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    processFrame(buffer);
  }
};
