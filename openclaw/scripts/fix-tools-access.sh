#!/usr/bin/env bash
set -euo pipefail

log() { printf -- "[tools-fix] %s\n" "$*"; }

# OpenClaw: Fix per-agent tools access for OAuth-authenticated sessions.
#
# Problem: Agents connecting via OAuth cannot call OpenClaw tools.
#
# Root causes:
#   1. Tools denylist blocks all tool access (FORTRESS MODE leftover)
#   2. Per-agent tool permissions not configured for OAuth providers
#   3. session.scope = "per-channel-peer" but tools ACL bound to API-key identity
#   4. OpenClaw tool gateway not started (poll loop issue)
#
# This script:
#   - Clears any blanket denylist
#   - Enables per-provider tool access
#   - Verifies tool availability for each OAuth provider

OPENCLAW_DIR="${HOME}/.openclaw"
CONFIG_FILE="${OPENCLAW_DIR}/openclaw.json"
BACKUP_FILE="${OPENCLAW_DIR}/openclaw.json.bak.$(date +%Y%m%d%H%M%S)"

backup_config() {
    if [[ -f "${CONFIG_FILE}" ]]; then
        cp "${CONFIG_FILE}" "${BACKUP_FILE}"
        log "Config backed up to ${BACKUP_FILE}"
    fi
}

check_current_denylist() {
    log "Checking current tools denylist..."
    if command -v openclaw &>/dev/null; then
        openclaw config get tools.denylist 2>/dev/null || log "(no denylist key found — using config file)"
    fi
}

apply_tools_config() {
    log "Applying per-agent tools access configuration..."

    # Remove blanket denylist — empty array = deny nothing
    openclaw config set tools.denylist '[]'

    # Enable tool access for each OAuth provider
    openclaw config set tools.perAgentAccess.anthropic.enabled true
    openclaw config set tools.perAgentAccess.anthropic.allowTools '__all__'

    openclaw config set tools.perAgentAccess.openai.enabled true
    openclaw config set tools.perAgentAccess.openai.allowTools '__all__'

    openclaw config set tools.perAgentAccess.google.enabled true
    openclaw config set tools.perAgentAccess.google.allowTools '__all__'

    log "Per-agent tools access config applied."
}

verify_tools_available() {
    log "Listing available OpenClaw tools..."
    openclaw tools list 2>/dev/null || log "(openclaw tools list not available — check gateway status)"
}

verify_per_provider() {
    for provider in anthropic openai google; do
        log "Checking tool access for provider: ${provider}..."
        openclaw tools list --provider "${provider}" 2>/dev/null \
            && log "  ${provider}: tools accessible" \
            || log "  WARNING: ${provider}: tools not accessible — check auth status"
    done
}

check_gateway_tools_poll() {
    log "Verifying OpenClaw tool gateway is polling..."
    if openclaw status 2>/dev/null | grep -qi "tools.*running\|tools.*active"; then
        log "Tool gateway: RUNNING"
    else
        log "WARNING: Tool gateway poll loop may not be running."
        log "If agents cannot call tools, ensure the gateway startup includes:"
        log "  poll().catch(...)"
        log "  pollControlQueue().catch(...)"
        log "See skill: openclaw-gateway-poll-startup"
    fi
}

print_oauth_tools_note() {
    log ""
    log "NOTE: For OAuth sessions to access tools, OpenClaw must:"
    log "  1. Associate the OAuth session identity with the provider"
    log "  2. Apply the tools ACL for that provider (now set to __all__)"
    log "  3. Have the tool gateway running and polling"
    log ""
    log "If a specific provider still cannot access tools after this fix:"
    log "  - Verify auth: openclaw models status"
    log "  - Check session: openclaw sessions list"
    log "  - Review logs: log stream --process openclaw 2>/dev/null"
}

main() {
    log "=== Tools Access Fix for OAuth Agents (Mac Mini) ==="

    if [[ ! -d "${OPENCLAW_DIR}" ]]; then
        log "ERROR: ${OPENCLAW_DIR} not found. Is OpenClaw installed?"
        exit 1
    fi

    backup_config
    check_current_denylist
    apply_tools_config
    verify_tools_available
    verify_per_provider
    check_gateway_tools_poll
    print_oauth_tools_note

    log ""
    log "DONE — Tools access fix applied."
    log "Restart openclaw gateway:"
    log "  launchctl kickstart -k gui/\$(id -u)/com.openclaw.gateway"
}

main "$@"
