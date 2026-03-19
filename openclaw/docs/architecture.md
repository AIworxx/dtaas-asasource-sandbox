# OpenClaw Architecture — Mac Mini (michaels-mac-mini-1)

## Overview

OpenClaw is a Node.js gateway that manages multi-provider LLM sessions with
OAuth-based authentication, tool access control, and integration channels
(Discord, Telegram). On the Mac Mini it runs as a macOS LaunchAgent,
persisting across login and restarting on crash.

**Host:** michaels-mac-mini-1 (Tailscale: 100.123.58.64)
**Gateway port:** 18789 (loopback only — access via SSH tunnel)
**Config dir:** `~/.openclaw/`

---

## Component Map

```
Mac Mini (100.123.58.64)
│
├── OpenClaw Gateway (LaunchAgent: com.openclaw.gateway)
│   ├── HTTP API      → localhost:18789   (loopback-bound, SSH-tunnel access only)
│   ├── OAuth Manager → ~/.openclaw/tokens/
│   │   ├── anthropic  → ~/.claude/.credentials  (Claude Max setup-token)
│   │   ├── openai     → ~/.openclaw/tokens/openai.json
│   │   └── google     → ~/.openclaw/tokens/google.json
│   │
│   ├── Tool Gateway  → polls for tool calls from connected agents
│   │   └── Per-provider ACL: anthropic=__all__, openai=__all__, google=__all__
│   │
│   └── Integrations
│       └── Discord Bot → polls getUpdates (2s interval), sends via API
│
└── Agent Comms (transport: discord)
    ├── Agent → Discord channel → OpenClaw reads via poll
    └── OpenClaw → Discord API  → Agent reads via webhooks/bot
```

---

## OAuth Authentication

### Claude (Anthropic)

**Method:** `setup-token` flow (PKCE-safe for headless environments)

```
Local machine:  claude setup-token  →  copy token
Mac Mini:       openclaw models auth setup-token --provider anthropic  →  paste token
Stored at:      ~/.claude/.credentials
```

**Token persistence:** Claude credentials survive process restarts because they
are written to disk in `~/.claude/`. The LaunchAgent sets `HOME=/Users/<user>`
explicitly so the service always finds credentials.

**CRITICAL:** Never run `claude setup-token` again on the local machine while
the token is active on the Mac Mini — this invalidates the Mac Mini session.

### OpenAI (GPT)

**Method:** OAuth 2.0 (client credentials / authorization code grant)

```
Credentials:  ~/.openclaw/.env  →  OPENAI_CLIENT_ID, OPENAI_CLIENT_SECRET
Tokens:       ~/.openclaw/tokens/openai.json
```

OpenClaw handles token refresh automatically when `tokenPersist: true`.
Tokens survive restarts.

### Google (Gemini)

**Method:** OAuth2 via service account (preferred) or user credentials

```
Option A (preferred): Service account key
  GOOGLE_APPLICATION_CREDENTIALS=/path/to/sa-key.json
  Tokens: ~/.openclaw/tokens/google.json

Option B: User OAuth2 (requires browser flow once)
  Credentials: ~/.openclaw/google-credentials.json
  Tokens:      ~/.openclaw/tokens/google.json
```

---

## Discord Integration

**Transport:** Discord Bot (not webhooks for inbound — webhooks are outbound only)

```
Inbound:  Bot polls Discord getUpdates (2s interval via OpenClaw pollControlQueue)
Outbound: Direct channel message via Discord API
Two-way:  Both directions active simultaneously
```

**Required Bot Permissions:**
- `Send Messages`
- `View Channel`
- `Read Message History`

**Required Privileged Intents (Discord Developer Portal):**
- `MESSAGE CONTENT INTENT` — **critical for reading message text**
- `SERVER MEMBERS INTENT`

**Common failure:** `MESSAGE CONTENT INTENT` disabled causes the bot to see
empty message strings — appears broken with no error.

---

## Agent-to-Agent Communication

Agents communicate via Discord as the message bus:

```
Agent A → Discord channel #agent-comms → OpenClaw polls → routes to Agent B
Agent B → Discord channel #agent-comms → OpenClaw polls → routes to Agent A
```

OpenClaw config: `agentComms.transport = "discord"` with retry
(3 attempts, 5s delay).

**Startup requirement:** `poll()` and `pollControlQueue()` must be called at
gateway startup, or the service starts but never processes messages.
See skill: `openclaw-gateway-poll-startup`.

---

## Tools Access

Tools are gated per OAuth provider session. The fix removes any blanket
denylist and grants each OAuth provider full tool access:

```json
{
  "tools": {
    "denylist": [],
    "perAgentAccess": {
      "anthropic": { "enabled": true, "allowTools": "__all__" },
      "openai":    { "enabled": true, "allowTools": "__all__" },
      "google":    { "enabled": true, "allowTools": "__all__" }
    }
  }
}
```

**Security note:** `__all__` grants full tool access. If FORTRESS MODE is
required, re-enable the denylist after audit (see `openclaw-fortress-deployment`
skill).

---

## macOS Service Management

```bash
# Status
launchctl list | grep openclaw

# Restart
launchctl kickstart -k gui/$(id -u)/com.openclaw.gateway

# Logs
tail -f ~/Library/Logs/openclaw/gateway.log
tail -f ~/Library/Logs/openclaw/gateway.err

# Stop
launchctl unload ~/Library/LaunchAgents/com.openclaw.gateway.plist

# Reinstall
./openclaw/scripts/install-launchd.sh
```

---

## Required Environment Variables

Store in `~/.openclaw/.env` (chmod 600, never commit):

```bash
# Discord
DISCORD_BOT_TOKEN=           # discord.com/developers → Bot → Token
DISCORD_GUILD_ID=            # right-click server → Copy Server ID
DISCORD_AGENT_CHANNEL_ID=    # right-click channel → Copy Channel ID
DISCORD_WEBHOOK_URL=         # channel → Edit → Integrations → Webhooks
DISCORD_ALLOWED_CHANNELS=    # comma-separated channel IDs

# OpenAI
OPENAI_CLIENT_ID=            # platform.openai.com → OAuth Apps
OPENAI_CLIENT_SECRET=        # same location

# Google
GOOGLE_CLIENT_ID=            # console.cloud.google.com → Credentials
GOOGLE_CLIENT_SECRET=        # same location
GOOGLE_PROJECT_ID=           # GCP project with Gemini API enabled
GOOGLE_APPLICATION_CREDENTIALS=  # path to service account JSON (optional)
```

---

## Deployment Verification Checklist

```bash
# 1. All OAuth providers authenticated
openclaw models status

# 2. Gateway running
launchctl list | grep openclaw

# 3. Claude auth
claude auth status

# 4. Discord bot reachable
curl -s -H "Authorization: Bot $DISCORD_BOT_TOKEN" \
  https://discord.com/api/v10/users/@me | python3 -m json.tool

# 5. Tools available
openclaw tools list

# 6. Check logs for errors
tail -50 ~/Library/Logs/openclaw/gateway.log
```

---

## Troubleshooting

| Problem | Root Cause | Fix |
|---------|------------|-----|
| Claude logs out after restart | `HOME` not set in LaunchAgent | Plist has explicit `HOME` key |
| Claude logs out after setup-token on local machine | Shared token invalidated | Never re-run setup-token locally; refresh only on Mac Mini |
| Discord bot sees empty messages | `MESSAGE CONTENT INTENT` disabled | Enable in Discord Developer Portal |
| Discord poll loop not running | `poll()` not called at startup | Ensure gateway.js calls `poll()` + `pollControlQueue()` at end of file |
| OAuth agent cannot call tools | Blanket denylist active | Run `fix-tools-access.sh` |
| Tools work locally but not via OAuth session | Session not bound to provider ACL | Set `perAgentAccess` per provider |
| OpenClaw not starting at login | LaunchAgent plist missing | Run `install-launchd.sh` |
| Port 18789 not reachable remotely | Correct — loopback-bound | SSH tunnel: `ssh -N -L 18789:127.0.0.1:18789 <mac-mini>` |
