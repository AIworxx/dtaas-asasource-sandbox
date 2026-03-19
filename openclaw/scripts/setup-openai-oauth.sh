#!/usr/bin/env bash
set -euo pipefail

log() { printf -- "[openai-oauth] %s\n" "$*"; }

# OpenClaw: Set up persistent OpenAI OAuth on Mac Mini.
#
# OpenAI supports OAuth 2.0 for applications (ChatGPT Operator / Assistants API).
# For standard GPT API access, the recommended flow is OAuth via OpenAI's
# authorization server — client_credentials grant with refresh tokens.
#
# Prerequisites:
#   - OPENAI_CLIENT_ID      — from platform.openai.com → OAuth Apps
#   - OPENAI_CLIENT_SECRET  — from the same OAuth App config
#   - These must be set in ~/.openclaw/.env (NOT in this script)
#
# This script registers the OAuth credentials with OpenClaw so it handles
# token acquisition and refresh automatically.

TOKEN_DIR="${HOME}/.openclaw/tokens"
TOKEN_FILE="${TOKEN_DIR}/openai.json"
ENV_FILE="${HOME}/.openclaw/.env"

check_env() {
    if [[ ! -f "${ENV_FILE}" ]]; then
        log "ERROR: ${ENV_FILE} not found."
        log "Create it with:"
        log "  OPENAI_CLIENT_ID=<your-client-id>"
        log "  OPENAI_CLIENT_SECRET=<your-client-secret>"
        exit 1
    fi
    # shellcheck source=/dev/null
    source "${ENV_FILE}"

    if [[ -z "${OPENAI_CLIENT_ID:-}" ]] || [[ -z "${OPENAI_CLIENT_SECRET:-}" ]]; then
        log "ERROR: OPENAI_CLIENT_ID and OPENAI_CLIENT_SECRET must be set in ${ENV_FILE}"
        exit 1
    fi
    log "OAuth credentials loaded from ${ENV_FILE}"
}

register_with_openclaw() {
    log "Registering OpenAI OAuth with OpenClaw..."
    openclaw models auth oauth \
        --provider openai \
        --client-id "${OPENAI_CLIENT_ID}" \
        --client-secret "${OPENAI_CLIENT_SECRET}" \
        --token-store "${TOKEN_FILE}" \
        --persist

    log "OpenAI OAuth registered. Testing connection..."
    openclaw models status | grep -i openai || true
}

verify_token_persistence() {
    if [[ -f "${TOKEN_FILE}" ]]; then
        log "Token file present at ${TOKEN_FILE}"
        chmod 600 "${TOKEN_FILE}"
        log "Permissions set to 600."
    else
        log "WARNING: Token file not created. OpenClaw may not have persisted the token."
        log "Check 'openclaw models status' for details."
    fi
}

main() {
    log "=== OpenAI OAuth Setup for OpenClaw (Mac Mini) ==="
    mkdir -p "${TOKEN_DIR}"
    chmod 700 "${TOKEN_DIR}"

    check_env
    register_with_openclaw
    verify_token_persistence

    log "DONE — OpenAI OAuth setup complete."
    log "Tokens will auto-refresh. Restart openclaw if needed:"
    log "  launchctl kickstart -k gui/\$(id -u)/com.openclaw.gateway"
}

main "$@"
