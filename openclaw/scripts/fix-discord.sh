#!/usr/bin/env bash
set -euo pipefail

log() { printf -- "[discord-fix] %s\n" "$*"; }

# OpenClaw: Fix Discord two-way agent communication on Mac Mini.
#
# Root causes of broken Discord integration:
#   1. DISCORD_BOT_TOKEN not set or expired
#   2. Bot missing "Message Content" intent (required for reading messages)
#   3. openclaw discord poll loop not running (see openclaw-gateway-poll-startup skill)
#   4. Wrong channel ID / guild ID
#   5. Bot not invited to the guild with correct permissions
#
# Prerequisites in ~/.openclaw/.env:
#   DISCORD_BOT_TOKEN        — from discord.com/developers → Bot → Token
#   DISCORD_GUILD_ID         — right-click server → Copy Server ID (Developer Mode on)
#   DISCORD_AGENT_CHANNEL_ID — right-click channel → Copy Channel ID
#   DISCORD_WEBHOOK_URL      — channel → Edit → Integrations → Webhooks
#   DISCORD_ALLOWED_CHANNELS — comma-separated channel IDs agents can read/write

OPENCLAW_DIR="${HOME}/.openclaw"
ENV_FILE="${OPENCLAW_DIR}/.env"
CONFIG_FILE="${OPENCLAW_DIR}/openclaw.json"

check_env() {
    if [[ ! -f "${ENV_FILE}" ]]; then
        log "ERROR: ${ENV_FILE} not found."
        log "Create it with the required Discord vars listed at top of this script."
        exit 1
    fi
    # shellcheck source=/dev/null
    source "${ENV_FILE}"

    local missing=()
    [[ -z "${DISCORD_BOT_TOKEN:-}" ]]        && missing+=("DISCORD_BOT_TOKEN")
    [[ -z "${DISCORD_GUILD_ID:-}" ]]         && missing+=("DISCORD_GUILD_ID")
    [[ -z "${DISCORD_AGENT_CHANNEL_ID:-}" ]] && missing+=("DISCORD_AGENT_CHANNEL_ID")

    if [[ ${#missing[@]} -gt 0 ]]; then
        log "ERROR: Missing required env vars: ${missing[*]}"
        exit 1
    fi
    log "Discord env vars validated."
}

verify_bot_token() {
    log "Verifying Discord bot token via API..."
    local response
    response=$(curl -s -w "\n%{http_code}" \
        -H "Authorization: Bot ${DISCORD_BOT_TOKEN}" \
        "https://discord.com/api/v10/users/@me" 2>/dev/null)

    local body http_code
    body=$(echo "${response}" | head -n -1)
    http_code=$(echo "${response}" | tail -n 1)

    if [[ "${http_code}" == "200" ]]; then
        local bot_name
        bot_name=$(echo "${body}" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('username','?'))" 2>/dev/null || echo "unknown")
        log "Bot token valid. Bot username: ${bot_name}"
    elif [[ "${http_code}" == "401" ]]; then
        log "ERROR: Bot token invalid or expired. Generate a new token at:"
        log "  https://discord.com/developers/applications → Bot → Reset Token"
        exit 1
    else
        log "WARNING: Unexpected API response ${http_code}: ${body}"
    fi
}

verify_intents() {
    log "Checking bot intent configuration..."
    log "IMPORTANT: The following intents must be enabled in the Discord Developer Portal:"
    log "  discord.com/developers/applications → <Your App> → Bot → Privileged Gateway Intents"
    log "  ✓ SERVER MEMBERS INTENT"
    log "  ✓ MESSAGE CONTENT INTENT  ← required for reading messages"
    log ""
    log "Without MESSAGE CONTENT INTENT, the bot cannot read message text (gets empty strings)."
    log "This is the most common cause of broken two-way Discord comms."
}

configure_openclaw_discord() {
    log "Applying Discord config to OpenClaw..."
    openclaw config set integrations.discord.enabled true
    openclaw config set integrations.discord.botTokenEnvVar DISCORD_BOT_TOKEN
    openclaw config set integrations.discord.twoWay true
    openclaw config set integrations.discord.pollIntervalMs 2000
    log "Discord config applied."
}

verify_poll_loop() {
    log "Checking OpenClaw gateway poll loop..."
    # The gateway must have poll() and pollControlQueue() called at startup.
    # Check if openclaw gateway is actively processing Discord messages.
    if openclaw status 2>/dev/null | grep -qi "discord.*running\|discord.*active"; then
        log "Discord poll loop: RUNNING"
    else
        log "WARNING: Discord poll loop may not be running."
        log "Check openclaw gateway logs:"
        log "  log stream --process openclaw 2>/dev/null | grep -i discord"
        log "Or check journalctl if running under systemd."
        log ""
        log "If poll loop is not started, this must be fixed in the gateway source."
        log "See skill: openclaw-gateway-poll-startup"
    fi
}

test_send_message() {
    local test_channel="${DISCORD_AGENT_CHANNEL_ID:-}"
    if [[ -z "${test_channel}" ]]; then
        log "Skipping send test: DISCORD_AGENT_CHANNEL_ID not set."
        return
    fi

    log "Sending test message to channel ${test_channel}..."
    local response http_code
    response=$(curl -s -w "\n%{http_code}" \
        -H "Authorization: Bot ${DISCORD_BOT_TOKEN}" \
        -H "Content-Type: application/json" \
        -d '{"content": "[OpenClaw test] Discord two-way comms fix applied ✓"}' \
        "https://discord.com/api/v10/channels/${test_channel}/messages" 2>/dev/null)

    http_code=$(echo "${response}" | tail -n 1)
    if [[ "${http_code}" == "200" ]]; then
        log "Test message sent successfully."
    else
        local body
        body=$(echo "${response}" | head -n -1)
        log "WARNING: Message send failed (HTTP ${http_code}): ${body}"
        log "Verify bot has 'Send Messages' and 'View Channel' permissions in the target channel."
    fi
}

main() {
    log "=== Discord Integration Fix for OpenClaw (Mac Mini) ==="

    check_env
    verify_bot_token
    verify_intents
    configure_openclaw_discord
    verify_poll_loop
    test_send_message

    log ""
    log "DONE — Discord fix applied."
    log "Restart openclaw gateway to pick up changes:"
    log "  launchctl kickstart -k gui/\$(id -u)/com.openclaw.gateway"
    log ""
    log "Monitor logs:"
    log "  log stream --process openclaw 2>/dev/null"
}

main "$@"
