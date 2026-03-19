#!/usr/bin/env bash
set -euo pipefail

log() { printf -- "[apply-fixes] %s\n" "$*"; }

# Master script: apply all OpenClaw fixes on Mac Mini.
# Run this from the openclaw/scripts/ directory.
#
# USAGE:
#   ./apply-all-fixes.sh [--dry-run]
#
# Prerequisites:
#   ~/.openclaw/.env  must exist with required vars (see individual scripts)
#   OpenClaw must be installed and running

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DRY_RUN=false
STEP=0
ERRORS=()

step() {
    STEP=$((STEP + 1))
    log "--- Step ${STEP}: $* ---"
}

run() {
    if [[ "${DRY_RUN}" == "true" ]]; then
        log "[DRY RUN] Would run: $*"
    else
        "$@"
    fi
}

track_error() {
    ERRORS+=("$1")
    log "ERROR in step: $1"
}

check_prerequisites() {
    step "Checking prerequisites"

    # OpenClaw installed?
    if ! command -v openclaw &>/dev/null; then
        log "ERROR: openclaw command not found."
        log "Install OpenClaw first: https://openclaw.dev/install"
        exit 1
    fi
    log "openclaw: $(openclaw --version 2>/dev/null || echo 'found')"

    # Node 22+?
    local node_ver
    node_ver=$(node --version 2>/dev/null || echo "not found")
    log "node: ${node_ver}"
    if [[ "${node_ver}" == "not found" ]]; then
        log "WARNING: Node.js not found. Install Node 22: brew install node@22"
    fi

    # .env file?
    if [[ ! -f "${HOME}/.openclaw/.env" ]]; then
        log "WARNING: ~/.openclaw/.env not found."
        log "Create it with: DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, etc."
        log "See openclaw/docs/architecture.md for full variable list."
    fi
}

apply_claude_oauth() {
    step "Claude OAuth (persistent)"
    run "${SCRIPT_DIR}/setup-claude-oauth.sh" \
        && log "Claude OAuth: OK" \
        || track_error "Claude OAuth"
}

apply_openai_oauth() {
    step "OpenAI OAuth (persistent)"
    run "${SCRIPT_DIR}/setup-openai-oauth.sh" \
        && log "OpenAI OAuth: OK" \
        || track_error "OpenAI OAuth"
}

apply_gemini_oauth() {
    step "Gemini OAuth2 (persistent)"
    run "${SCRIPT_DIR}/setup-gemini-oauth.sh" \
        && log "Gemini OAuth: OK" \
        || track_error "Gemini OAuth"
}

apply_discord_fix() {
    step "Discord two-way integration"
    run "${SCRIPT_DIR}/fix-discord.sh" \
        && log "Discord: OK" \
        || track_error "Discord"
}

apply_tools_fix() {
    step "Tools access for OAuth agents"
    run "${SCRIPT_DIR}/fix-tools-access.sh" \
        && log "Tools access: OK" \
        || track_error "Tools access"
}

install_launchd() {
    step "macOS LaunchAgent (persistence across restarts)"
    run "${SCRIPT_DIR}/install-launchd.sh" \
        && log "LaunchAgent: OK" \
        || track_error "LaunchAgent"
}

restart_openclaw() {
    step "Restarting OpenClaw gateway"
    if [[ "${DRY_RUN}" == "true" ]]; then
        log "[DRY RUN] Would restart: launchctl kickstart -k gui/\$(id -u)/com.openclaw.gateway"
        return
    fi
    if launchctl kickstart -k "gui/$(id -u)/com.openclaw.gateway" 2>/dev/null; then
        log "Gateway restarted."
        sleep 3
        openclaw status 2>/dev/null || log "(openclaw status not available)"
    else
        log "WARNING: Could not restart via launchctl. Try manually:"
        log "  launchctl kickstart -k gui/\$(id -u)/com.openclaw.gateway"
    fi
}

verify_all() {
    step "Final verification"

    log "OpenClaw status:"
    openclaw status 2>/dev/null || log "(status not available)"

    log ""
    log "Model auth status:"
    openclaw models status 2>/dev/null || log "(not available)"

    log ""
    log "Checking Claude auth:"
    claude auth status 2>/dev/null || log "(claude auth status not available)"
}

print_summary() {
    log ""
    log "========================================="
    log "OpenClaw Fix Summary"
    log "========================================="
    if [[ ${#ERRORS[@]} -eq 0 ]]; then
        log "ALL FIXES APPLIED SUCCESSFULLY"
    else
        log "COMPLETED WITH ERRORS:"
        for err in "${ERRORS[@]}"; do
            log "  ✗ ${err}"
        done
        log ""
        log "Review errors above and re-run individual scripts as needed."
    fi
    log "========================================="
}

main() {
    if [[ "${1:-}" == "--dry-run" ]]; then
        DRY_RUN=true
        log "DRY RUN mode — no changes will be made."
    fi

    log "=== OpenClaw Full Fix (Mac Mini) ==="
    log "Date: $(date)"
    log "User: $(id -un)"
    log ""

    check_prerequisites
    apply_claude_oauth
    apply_openai_oauth
    apply_gemini_oauth
    apply_discord_fix
    apply_tools_fix
    install_launchd
    restart_openclaw
    verify_all
    print_summary
}

main "$@"
