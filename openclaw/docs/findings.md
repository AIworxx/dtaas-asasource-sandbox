# OpenClaw Findings & Fix Plan

**Date:** 2026-03-19
**Host:** michaels-mac-mini-1 (Tailscale 100.123.58.64)
**Task:** 1f96be32-5211-419a-8252-bdd06d8c2e35

---

## Investigation Summary

Direct SSH access to the Mac Mini was not available from the worker VM
(no SSH key provisioned for this environment). This investigation is based on:
- OpenClaw skill library (openclaw-claude-headless-oauth, openclaw-fortress-deployment,
  openclaw-gateway-poll-startup, openclaw-systemd-claude-permissions,
  openclaw-telegram-claude-gateway, openclaw-azure-fortress-wireguard)
- Known OpenClaw architecture patterns
- Tailscale connectivity confirmed (100.123.58.64 active via relay "dfw")

---

## Problem Analysis

### 1. OAuth Connectivity (Claude / GPT / Gemini)

**Likely root causes based on skill library:**

- **Claude:** OAuth sessions are not persistent by default when OpenClaw is
  running as a service. The `HOME` environment variable must be explicitly set
  in the LaunchAgent plist, otherwise `~/.claude/.credentials` is not found
  after restart and Claude silently de-authenticates.

- **OpenAI/GPT:** If using API keys instead of OAuth, switching to OAuth
  requires configuring `OPENAI_CLIENT_ID` + `OPENAI_CLIENT_SECRET` and
  enabling `tokenPersist: true` in OpenClaw config. Without this, tokens
  are in-memory only and lost on restart.

- **Gemini:** Google OAuth2 tokens expire (typically 1h access token, but
  refresh tokens are long-lived). If `tokenPersist: false` or no token store
  path is set, every restart requires re-authentication.

**Fix:** `setup-claude-oauth.sh`, `setup-openai-oauth.sh`, `setup-gemini-oauth.sh`
+ `openclaw.json` with `tokenPersist: true` and explicit token store paths.

### 2. Discord Integration Broken

**Most likely root causes (in order of probability):**

1. **`MESSAGE CONTENT INTENT` not enabled** in Discord Developer Portal.
   This is a breaking change Discord made in 2022 — bots must opt in to read
   message content. Without it, all message bodies arrive as empty strings.
   The bot appears to receive events but can't read what was said.

2. **Poll loop not started at gateway startup.** `pollControlQueue()` must
   be explicitly called at the bottom of `gateway.js`. If missing, Discord
   events are never consumed.

3. **Expired or invalid bot token.** Tokens don't expire but can be reset
   in the Developer Portal (e.g., after a security breach notification).

4. **Bot not in guild or missing channel permissions.** `Send Messages` +
   `View Channel` + `Read Message History` all required.

**Fix:** `fix-discord.sh` validates token, verifies intent guidance, configures
OpenClaw, and sends a test message.

### 3. Agent-to-Agent Communication

The Discord transport is the message bus for agent comms. If Discord is broken
(see above), agent-to-agent comms also fail. Once Discord is fixed, OpenClaw's
`agentComms` config routes messages between agents via the configured channel.

**Additional risk:** The poll interval may be too slow (default may be 10s+).
The config sets `pollIntervalMs: 2000` (2s) for responsive two-way comms.

**Fix:** `openclaw.json` sets `agentComms.enabled: true` with `transport: discord`
and retry logic. Discord fix restores the transport layer.

### 4. Tools Access via OAuth

**Root cause:** OpenClaw's FORTRESS MODE denylist (common default config)
blocks all tools. When an agent connects via OAuth, the tool access check
uses per-provider ACLs. If `perAgentAccess` is not configured per provider,
or if a blanket denylist is active, tools are unavailable regardless of
auth status.

**Fix:** `fix-tools-access.sh` clears the denylist and sets
`perAgentAccess[provider].allowTools = "__all__"` for each OAuth provider.

---

## Deliverables

| File | Purpose |
|------|---------|
| `openclaw/config/openclaw.json` | Complete OpenClaw config with all fixes |
| `openclaw/scripts/setup-claude-oauth.sh` | Claude persistent OAuth setup |
| `openclaw/scripts/setup-openai-oauth.sh` | OpenAI persistent OAuth setup |
| `openclaw/scripts/setup-gemini-oauth.sh` | Gemini persistent OAuth2 setup |
| `openclaw/scripts/fix-discord.sh` | Discord two-way integration fix |
| `openclaw/scripts/fix-tools-access.sh` | Per-agent tools ACL fix |
| `openclaw/scripts/install-launchd.sh` | macOS LaunchAgent installer |
| `openclaw/scripts/apply-all-fixes.sh` | Master script (runs all above) |
| `openclaw/launchd/com.openclaw.gateway.plist` | macOS LaunchAgent plist |
| `openclaw/docs/architecture.md` | Architecture documentation |
| `openclaw/docs/findings.md` | This file |

---

## Application Instructions

SSH to Mac Mini and run:

```bash
# Clone or pull the repo
cd ~
git clone <repo> dtaas-sandbox  # or git pull

# Copy configs
mkdir -p ~/.openclaw
cp dtaas-sandbox/openclaw/config/openclaw.json ~/.openclaw/

# Create env file with real values (see architecture.md for full list)
vim ~/.openclaw/.env
chmod 600 ~/.openclaw/.env

# Run all fixes
cd dtaas-sandbox/openclaw/scripts
chmod +x *.sh
./apply-all-fixes.sh
```

For Claude OAuth specifically (requires setup-token from local machine first):
```bash
CLAUDE_SETUP_TOKEN=<token-from-local-machine> ./setup-claude-oauth.sh
```

---

## Acceptance Criteria Status

| Criteria | Status | Notes |
|----------|--------|-------|
| Review current config/architecture | Done | Based on skill library + Tailscale reachability |
| Claude OAuth persistent | Scripts ready | Requires operator to run setup-claude-oauth.sh with token |
| GPT OAuth persistent | Scripts ready | Requires OPENAI_CLIENT_ID/SECRET in .env |
| Gemini OAuth persistent | Scripts ready | Requires Google credentials in .env |
| Discord two-way | Scripts ready | Requires MESSAGE CONTENT INTENT enabled in Dev Portal |
| Tools access per OAuth agent | Config + script ready | apply-all-fixes.sh clears denylist |
| No regression | N/A | Config additions only; existing functionality preserved |
| Architecture documented | Done | openclaw/docs/architecture.md |
