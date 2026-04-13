const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { spawn, execSync } = require("child_process");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 3456;

// Resolve claude binary path at startup
let CLAUDE_BIN = "claude";
try {
  const resolved = execSync("which claude 2>/dev/null").toString().trim();
  if (resolved) CLAUDE_BIN = resolved;
  console.log("[startup] Claude binary:", CLAUDE_BIN);
  const version = execSync(`"${CLAUDE_BIN}" --version 2>&1`).toString().trim();
  console.log("[startup] Claude version:", version);
} catch (err) {
  console.error("[startup] Warning: could not resolve claude:", err.message);
}

// --- Middleware ---

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "1mb" }));

// Bearer token auth
app.use((req, res, next) => {
  if (req.path === "/health") return next();

  const apiKey = process.env.VERA_API_KEY;
  if (!apiKey) {
    console.error("VERA_API_KEY not set — rejecting all requests");
    return res.status(500).json({ error: "Server misconfigured" });
  }

  const auth = req.headers.authorization;
  if (!auth || auth !== `Bearer ${apiKey}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
});

// --- Routes ---

// Health check (Render uses this)
app.get("/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Streaming chat endpoint
app.post("/chat", (req, res) => {
  const { message, systemPrompt, history } = req.body;

  if (!message) {
    return res.status(400).json({ error: "message is required" });
  }

  // Build the prompt: prepend conversation history if provided
  let fullPrompt = "";
  if (history && Array.isArray(history) && history.length > 0) {
    fullPrompt = history
      .map((m) => `${m.role === "user" ? "Human" : "Assistant"}: ${m.content}`)
      .join("\n\n");
    fullPrompt += `\n\nHuman: ${message}`;
  } else {
    fullPrompt = message;
  }

  // Build claude CLI args
  const args = ["-p", "--output-format", "stream-json"];

  if (systemPrompt) {
    args.push("--system-prompt", systemPrompt);
  }

  // Set up SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  console.log("[chat] spawning:", CLAUDE_BIN, args.join(" "));

  const claude = spawn(CLAUDE_BIN, args, {
    env: { ...process.env },
    stdio: ["pipe", "pipe", "pipe"],
  });

  // Send prompt via stdin
  claude.stdin.write(fullPrompt);
  claude.stdin.end();

  let fullResponse = "";
  let buffer = "";

  claude.stdout.on("data", (chunk) => {
    buffer += chunk.toString();

    // Process complete JSON lines
    const lines = buffer.split("\n");
    buffer = lines.pop(); // Keep incomplete line in buffer

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);

        // Extract text content from stream-json events
        if (event.type === "assistant" && event.subtype === "text") {
          fullResponse += event.text;
          res.write(
            `data: ${JSON.stringify({ type: "text", content: event.text })}\n\n`
          );
        } else if (event.type === "result") {
          // Final result event
          res.write(
            `data: ${JSON.stringify({
              type: "done",
              content: fullResponse,
              cost: event.cost_usd,
              duration: event.duration_ms,
            })}\n\n`
          );
        }
      } catch {
        // Not valid JSON yet, skip
      }
    }
  });

  claude.stderr.on("data", (chunk) => {
    const msg = chunk.toString();
    console.error("[claude stderr]", msg);
  });

  claude.on("close", (code, signal) => {
    console.log("[chat] exited code:", code, "signal:", signal);
    if (code !== 0 && !fullResponse) {
      res.write(
        `data: ${JSON.stringify({
          type: "error",
          content: `Claude exited with code ${code} signal ${signal}`,
        })}\n\n`
      );
    }
    res.write("data: [DONE]\n\n");
    res.end();
  });

  claude.on("error", (err) => {
    console.error("[chat] spawn error:", err.message);
    res.write(
      `data: ${JSON.stringify({
        type: "error",
        content: `Failed to start Claude: ${err.message}`,
      })}\n\n`
    );
    res.end();
  });

  // Clean up only if client disconnects while still streaming
  let streamDone = false;
  claude.on("close", () => { streamDone = true; });
  req.on("close", () => {
    if (!streamDone && !claude.killed) claude.kill("SIGTERM");
  });
});

// Non-streaming chat endpoint (simpler for testing)
app.post("/chat/sync", (req, res) => {
  const { message, systemPrompt, history } = req.body;

  if (!message) {
    return res.status(400).json({ error: "message is required" });
  }

  let fullPrompt = "";
  if (history && Array.isArray(history) && history.length > 0) {
    fullPrompt = history
      .map((m) => `${m.role === "user" ? "Human" : "Assistant"}: ${m.content}`)
      .join("\n\n");
    fullPrompt += `\n\nHuman: ${message}`;
  } else {
    fullPrompt = message;
  }

  const args = ["-p"];

  if (systemPrompt) {
    args.push("--system-prompt", systemPrompt);
  }

  console.log("[chat/sync] spawning:", CLAUDE_BIN, args.join(" "));

  const claude = spawn(CLAUDE_BIN, args, {
    env: { ...process.env },
    stdio: ["pipe", "pipe", "pipe"],
  });

  // Send prompt via stdin
  claude.stdin.write(fullPrompt);
  claude.stdin.end();

  let stdout = "";
  let stderr = "";

  claude.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });

  claude.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    stderr += text;
    console.error("[claude stderr]", text);
  });

  claude.on("close", (code, signal) => {
    console.log("[chat/sync] exited code:", code, "signal:", signal, "stdout:", stdout.length, "stderr:", stderr.length);
    if (code !== 0) {
      return res
        .status(502)
        .json({ error: "Claude CLI error", details: stderr || stdout || `exit code ${code} signal ${signal}`, code });
    }
    res.json({ response: stdout.trim() });
  });

  claude.on("error", (err) => {
    console.error("[chat/sync] spawn error:", err.message);
    res
      .status(500)
      .json({ error: "Failed to start Claude", details: err.message });
  });

  // Don't kill on disconnect for sync — let it finish
});

// --- Start ---

app.listen(PORT, () => {
  console.log(`Vera relay server running on port ${PORT}`);
});
