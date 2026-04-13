# Vera Relay — Deployment Guide

## What This Does

Runs a lightweight Express server on Render that proxies chat requests from Vera Mobile (Obsidian) to the Claude Code CLI, using your Claude Pro/Max subscription.

## Setup Steps

### 1. Get your Claude credentials as base64

On your local machine (where Claude Code is already authenticated):

```bash
cat ~/.claude/.credentials.json | base64 -w 0
```

On Windows (Git Bash):
```bash
cat ~/.claude/.credentials.json | base64 -w 0
```

Copy the entire output string.

### 2. Generate a shared API key

This is a secret that Vera Mobile will send to authenticate with your relay. Generate something random:

```bash
openssl rand -hex 32
```

Copy it — you'll use it in Render AND in the Vera mobile plugin settings.

### 3. Push to GitHub

```bash
cd vera-relay
git init
git add .
git commit -m "Initial vera-relay server"
gh repo create vera-relay --private --source . --push
```

### 4. Deploy on Render

1. Go to your Render dashboard
2. **New > Web Service** > connect the `vera-relay` repo
3. Settings:
   - **Build Command:** `npm install && chmod +x start.sh`
   - **Start Command:** `./start.sh`
   - **Health Check Path:** `/health`
4. Environment variables (set these in the Render dashboard):
   - `VERA_API_KEY` = the random string from step 2
   - `CLAUDE_CREDENTIALS_B64` = the base64 string from step 1
   - `NODE_ENV` = `production`
5. Deploy

### 5. Verify

Once deployed, test the health endpoint:

```bash
curl https://vera-relay.onrender.com/health
```

Test a chat request:

```bash
curl -X POST https://vera-relay.onrender.com/chat/sync \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_VERA_API_KEY" \
  -d '{"message": "Hello, what is 2+2?"}'
```

## API Reference

### POST /chat (streaming)

SSE endpoint for real-time responses.

**Headers:**
- `Authorization: Bearer <VERA_API_KEY>`
- `Content-Type: application/json`

**Body:**
```json
{
  "message": "Your question here",
  "systemPrompt": "Optional system prompt",
  "history": [
    { "role": "user", "content": "Previous message" },
    { "role": "assistant", "content": "Previous response" }
  ]
}
```

**Response:** Server-Sent Events stream
- `data: {"type": "text", "content": "chunk of response"}`
- `data: {"type": "done", "content": "full response", "cost": 0.0, "duration": 1234}`
- `data: {"type": "error", "content": "error message"}`
- `data: [DONE]`

### POST /chat/sync (non-streaming)

Returns complete response as JSON. Simpler but no streaming.

**Same headers and body as above.**

**Response:**
```json
{
  "response": "The complete response text"
}
```

### GET /health

No auth required. Returns `{"status": "ok"}`.

## Token Refresh

The Claude OAuth token may expire periodically. If you notice auth failures:

1. Run `claude auth login` locally to refresh
2. Re-encode: `cat ~/.claude/.credentials.json | base64 -w 0`
3. Update `CLAUDE_CREDENTIALS_B64` in Render dashboard
4. Render will auto-redeploy

## Vera Mobile Plugin

The mobile plugin needs to be configured to point at your Render URL and send the bearer token. See the plugin settings for:
- **Relay URL:** `https://vera-relay.onrender.com`
- **API Key:** The same `VERA_API_KEY` value
