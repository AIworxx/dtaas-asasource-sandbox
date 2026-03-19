#!/usr/bin/env bash
set -euo pipefail

log() { printf -- "[gemini-oauth] %s\n" "$*"; }

# OpenClaw: Set up persistent Google Gemini OAuth2 on Mac Mini.
#
# Gemini uses Google OAuth2 (service account or user OAuth).
# This script uses the user OAuth flow (Application Default Credentials)
# which persists refresh tokens locally — suitable for long-running services.
#
# Prerequisites in ~/.openclaw/.env:
#   GOOGLE_CLIENT_ID       — from console.cloud.google.com → Credentials → OAuth 2.0
#   GOOGLE_CLIENT_SECRET   — same location
#   GOOGLE_PROJECT_ID      — your GCP project with Vertex AI / Gemini API enabled
#
# OR: Use a service account key (more appropriate for headless daemons):
#   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json

TOKEN_DIR="${HOME}/.openclaw/tokens"
GOOGLE_TOKEN_FILE="${TOKEN_DIR}/google.json"
ENV_FILE="${HOME}/.openclaw/.env"
CREDS_FILE="${HOME}/.openclaw/google-credentials.json"

check_env() {
    if [[ ! -f "${ENV_FILE}" ]]; then
        log "ERROR: ${ENV_FILE} not found."
        log "Create it with GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_PROJECT_ID"
        exit 1
    fi
    # shellcheck source=/dev/null
    source "${ENV_FILE}"
}

setup_service_account() {
    local sa_file="${GOOGLE_APPLICATION_CREDENTIALS:-}"
    if [[ -z "${sa_file}" ]] || [[ ! -f "${sa_file}" ]]; then
        log "No service account key found at GOOGLE_APPLICATION_CREDENTIALS."
        log "Falling back to user OAuth flow..."
        return 1
    fi

    log "Service account key found: ${sa_file}"
    cp "${sa_file}" "${CREDS_FILE}"
    chmod 600 "${CREDS_FILE}"

    log "Registering Gemini service account with OpenClaw..."
    openclaw models auth service-account \
        --provider google \
        --credentials "${CREDS_FILE}" \
        --token-store "${GOOGLE_TOKEN_FILE}" \
        --persist

    log "Service account registered."
    return 0
}

setup_user_oauth() {
    if [[ -z "${GOOGLE_CLIENT_ID:-}" ]] || [[ -z "${GOOGLE_CLIENT_SECRET:-}" ]]; then
        log "ERROR: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET required for user OAuth."
        exit 1
    fi

    log "Writing OAuth2 credentials to ${CREDS_FILE}..."
    cat > "${CREDS_FILE}" <<EOF
{
  "installed": {
    "client_id": "${GOOGLE_CLIENT_ID}",
    "client_secret": "${GOOGLE_CLIENT_SECRET}",
    "redirect_uris": ["http://localhost", "urn:ietf:wg:oauth:2.0:oob"],
    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
    "token_uri": "https://oauth2.googleapis.com/token"
  }
}
EOF
    chmod 600 "${CREDS_FILE}"

    log "Registering Gemini OAuth2 with OpenClaw..."
    openclaw models auth oauth2 \
        --provider google \
        --credentials "${CREDS_FILE}" \
        --token-store "${GOOGLE_TOKEN_FILE}" \
        --scopes "https://www.googleapis.com/auth/generative-language,https://www.googleapis.com/auth/cloud-platform" \
        --persist

    log "OAuth2 flow complete. Tokens stored at ${GOOGLE_TOKEN_FILE}"
}

verify_connection() {
    log "Verifying Gemini connection..."
    openclaw models status | grep -i google || true
    if [[ -f "${GOOGLE_TOKEN_FILE}" ]]; then
        chmod 600 "${GOOGLE_TOKEN_FILE}"
        log "Token file present and secured."
    else
        log "WARNING: Token file not found. Run 'openclaw models status' to debug."
    fi
}

main() {
    log "=== Gemini OAuth2 Setup for OpenClaw (Mac Mini) ==="
    mkdir -p "${TOKEN_DIR}"
    chmod 700 "${TOKEN_DIR}"

    check_env

    if ! setup_service_account; then
        setup_user_oauth
    fi

    verify_connection

    log "DONE — Gemini OAuth2 setup complete."
    log "Tokens auto-refresh. Restart openclaw if needed:"
    log "  launchctl kickstart -k gui/\$(id -u)/com.openclaw.gateway"
}

main "$@"
