#!/bin/bash
# Render startup script — installs Claude Code CLI and configures auth

set -e

echo "=== Vera Relay Startup ==="

# Install Claude Code CLI globally if not present
if ! command -v claude &> /dev/null; then
  echo "Installing Claude Code CLI..."
  npm install -g @anthropic-ai/claude-code
  echo "Claude Code CLI installed."
else
  echo "Claude Code CLI already installed."
fi

# Configure auth from base64-encoded credentials
if [ -n "$CLAUDE_CREDENTIALS_B64" ]; then
  echo "Configuring Claude Code auth..."
  mkdir -p ~/.claude
  printf '%s' "$CLAUDE_CREDENTIALS_B64" | tr -d '[:space:]' | base64 -d > ~/.claude/.credentials.json
  echo "Auth configured."
elif [ -f ~/.claude/.credentials.json ]; then
  echo "Using existing Claude Code credentials."
else
  echo "ERROR: No Claude credentials found."
  echo "Set CLAUDE_CREDENTIALS_B64 env var (base64-encoded ~/.claude/.credentials.json)"
  exit 1
fi

# Verify claude works
echo "Verifying Claude Code..."
claude auth status || {
  echo "ERROR: Claude auth verification failed."
  exit 1
}

# Find and export claude path
CLAUDE_PATH=$(which claude 2>/dev/null || npm root -g 2>/dev/null | xargs -I{} echo "{}/.bin/claude")
echo "Claude CLI path: $CLAUDE_PATH"
export CLAUDE_CLI_PATH="$CLAUDE_PATH"

# Start the relay server
echo "Starting Vera relay server..."
exec node server.js
