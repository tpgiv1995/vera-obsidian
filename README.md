# Vera - Claude Code in Obsidian

An Obsidian plugin that embeds Claude Code as a full agent inside your vault. Not a chat wrapper - it reads files, writes files, runs commands, resumes sessions, and operates with your vault's full context via CLAUDE.md.

## Architecture

```
Desktop (Electron)
  Obsidian -> vera-mobile plugin -> spawns `claude --print` locally
                                    -> OAuth via Claude Max subscription
                                    -> full tool use (read/write/edit/bash)
                                    -> session resumption via --resume

Mobile (iOS/Android)
  Obsidian -> vera-mobile plugin -> fetch to relay server on Render
                                    -> relay spawns `claude --print`
                                    -> OAuth via your Max credentials (base64 injected)
                                    -> text responses + {{read:path}} for vault access
```

Both paths authenticate through your Claude Max subscription. No per-token API costs.

## What's Included

```
plugin/          Obsidian plugin (vera-mobile)
  main.js        Plugin code (~1600 lines)
  styles.css     Plugin styles
  manifest.json  Plugin metadata
  data.json.example  Template for your settings (copy to data.json)

theme/           Lighthouse theme (standalone Obsidian theme)
  manifest.json  Theme metadata
  theme-template.css  Theme CSS with background image placeholder
  build-theme.js      Script to build theme.css with your own background image

relay/           Relay server for mobile support
  server.js      Express server that proxies to Claude Code CLI
  package.json   Dependencies
  start.sh       Startup script (decodes credentials, starts server)
  render.yaml    Render deployment config
  .env.example   Environment variable template
  DEPLOY.md      Deployment instructions

workflows.json   Workflow definitions (fire-and-forget scripts)
```

## Prerequisites

- [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) installed and authenticated (`claude` command works)
- [Claude Max subscription](https://claude.ai) (for OAuth - both desktop and relay use this)
- [Obsidian](https://obsidian.md) 1.4.5+
- Node.js 18+

## Setup - Desktop Only (quick start)

If you only need desktop, skip the relay server entirely.

1. Copy `plugin/` contents to `.obsidian/plugins/vera-mobile/` in your vault
2. Copy `plugin/data.json.example` to `plugin/data.json` and leave `relayUrl` empty
3. Enable the plugin in Obsidian Settings > Community Plugins
4. Open Claude Code terminal, run `claude` once to verify auth works
5. Restart Obsidian - the plugin auto-detects Claude Code and routes through it

## Setup - Theme

1. Create `.obsidian/themes/Lighthouse/` in your vault
2. Copy `theme/manifest.json` there
3. Build the theme CSS:
   ```bash
   # With a background image:
   node theme/build-theme.js /path/to/your/image.jpg
   # Without (solid dark background):
   node theme/build-theme.js
   ```
4. Copy the generated `theme/theme.css` to `.obsidian/themes/Lighthouse/theme.css`
5. In Obsidian: Settings > Appearance > Theme > select "Lighthouse"
6. Disable all CSS snippets (the theme handles everything)

## Setup - Mobile (relay server)

Needed if you want Vera on your phone.

1. Install Claude Code on your local machine, authenticate via `claude`
2. Base64 encode your credentials:
   ```bash
   base64 -w 0 ~/.claude/.credentials.json
   ```
3. Deploy the relay:
   - Fork/clone this repo
   - Deploy `relay/` to [Render](https://render.com) (or any Node.js host)
   - Set environment variables:
     - `CLAUDE_CREDENTIALS_B64` = the base64 string from step 2
     - `VERA_API_KEY` = any random secret string you choose
     - `PORT` = 10000 (Render default)
4. Update your `data.json`:
   ```json
   {
     "relayUrl": "https://your-app-name.onrender.com",
     "relayApiKey": "the-same-secret-string-from-step-3"
   }
   ```
5. Restart Obsidian on mobile

**Note:** OAuth tokens expire. When they do, re-run `claude` locally to refresh, then update `CLAUDE_CREDENTIALS_B64` on Render.

## Plugin Features

### Claude Code Backend (desktop)
- Spawns `claude --print --output-format stream-json --verbose`
- Session resumption via `--resume` for multi-turn conversations
- Permission mode selector (Full Access / Accept Edits / Auto / Ask)
- Status indicator showing tool calls in progress and completion time
- Token counter (input/output from stream events)
- Streaming response display

### Modes (persistent context)
Modes shape how Vera handles your next message without auto-sending. They persist until dismissed.

| Mode | Purpose |
|------|---------|
| Quick Lookup | Fast fact-finding, forces low effort |
| Orient | Deep briefing on a topic/project |
| Summarize | Structured executive summary |
| Doctor | Data integrity scan - find gaps and contradictions |
| Reclassify | Wiki merge/rename (`people: jordan -> jordan zobel`) |
| Ingest | Process raw files into wiki pages |
| Live Meeting | Grounded in active note transcript |

### Workflows (fire-and-forget)
Scripts that auto-send on click. Defined in `workflows.json`.

### Other
- Voice input via Whisper API (optional, needs OpenAI API key)
- File attachment from vault
- Active note context toggle
- Chat history with persistence
- Message queue (messages sent while streaming are queued and processed in order)
- Session journal writing (auto-logs to `vera/sessions/`)

## CLAUDE.md

The plugin works best with a `CLAUDE.md` in your vault root that describes your vault structure, naming conventions, and Vera's behavior. Claude Code reads this automatically on every invocation. See the [Claude Code docs](https://docs.anthropic.com/en/docs/claude-code) for the CLAUDE.md format.

## How the OAuth Flow Works

This is the part most people ask about. You don't implement OAuth yourself.

1. Install Claude Code CLI locally
2. Run `claude` - it opens a browser for Anthropic OAuth login
3. After login, credentials are saved to `~/.claude/.credentials.json`
4. For the relay server: base64 encode that file and set it as an env var
5. The relay's `start.sh` decodes it and writes it to `~/.claude/.credentials.json` on the server
6. Claude Code on the server thinks it authenticated locally

There is no refresh token mechanism in this setup. When tokens expire, you re-auth locally and update the env var.

## Cost

- Claude Max subscription: covers all CLI usage (desktop and relay)
- Render hosting (relay only): ~$7/month on Starter tier
- Whisper API (optional): pay-per-use via OpenAI

No per-token Anthropic API charges.

## Limitations

- Mobile has no tool use - Claude Code can't read/write files through the relay. The `{{read:path}}` syntax is a workaround where Vera requests files in her response and the plugin reads them locally.
- Session resumption doesn't carry across chat history loads (old chats start fresh sessions)
- The relay uses your personal OAuth credentials - not designed for multi-user access
- OAuth tokens expire and require manual refresh
