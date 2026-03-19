#!/usr/bin/env bash
set -euo pipefail

log() { printf -- "[claude-oauth] %s\n" "$*"; }

# OpenClaw: Set up persistent Claude (Anthropic) OAuth on Mac Mini
# Uses setup-token flow — does NOT require interactive browser on this machine.
#
# USAGE:
#   From your LOCAL authenticated Mac/machine:
#     1. Run: claude setup-token
#     2. Copy the token shown
#     3. SSH to Mac Mini and run: CLAUDE_SETUP_TOKEN=<token> ./setup-claude-oauth.sh
#
# OR run interactively: ./setup-claude-oauth.sh --interactive

CREDS_DIR="${HOME}/.claude"
TOKEN_FILE="${CREDS_DIR}/.credentials"

check_existing_auth() {
    if claude auth status 2>/dev/null | grep -q "Logged in"; then
        log "Claude is already authenticated."
        claude auth status
        return 0
    fi
    return 1
}

setup_via_setup_token() {
    local token="${CLAUDE_SETUP_TOKEN:-}"
    if [[ -z "${token}" ]]; then
        log "ERROR: CLAUDE_SETUP_TOKEN env var not set."
        log "Run 'claude setup-token' on a locally-authenticated machine and pass the token."
        exit 1
    fi

    log "Registering setup-token with OpenClaw..."
    openclaw models auth setup-token --provider anthropic <<< "${token}"

    log "Verifying..."
    openclaw models status | grep -i anthropic || true
    claude auth status || true
}

setup_via_port_forward() {
    # SSH tunnel method: requires operator to forward a local port from their
    # browser machine back to this VM so the PKCE callback can reach the
    # claude process running here.
    log "Starting claude auth login (SSH port-forward method)..."
    log ""
    log "  On your browser machine, run BEFORE opening the auth URL:"
    log "    ssh -N -L <PORT>:localhost:<PORT> <this-machine>"
    log ""
    log "  Then open the URL that appears below in your browser."
    log ""
    claude auth login
}

persist_credentials() {
    if [[ -f "${TOKEN_FILE}" ]]; then
        log "Credentials found at ${TOKEN_FILE} — ensuring correct permissions..."
        chmod 600 "${TOKEN_FILE}"
        log "Done. Credentials will persist across restarts."
    else
        log "WARNING: ${TOKEN_FILE} not found after auth. Check openclaw token storage."
    fi
}

main() {
    log "=== Claude OAuth Setup for OpenClaw (Mac Mini) ==="
    mkdir -p "${CREDS_DIR}"

    if check_existing_auth; then
        persist_credentials
        log "DONE — Claude OAuth already active and persistent."
        exit 0
    fi

    if [[ "${1:-}" == "--interactive" ]]; then
        setup_via_port_forward
    else
        setup_via_setup_token
    fi

    persist_credentials
    log "DONE — Claude OAuth setup complete."
    log "Restart openclaw service to pick up new credentials:"
    log "  launchctl kickstart -k gui/\$(id -u)/com.openclaw.gateway"
}

main "$@"
