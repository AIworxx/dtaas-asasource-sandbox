#!/usr/bin/env bash
set -euo pipefail

log() { printf -- "[launchd-install] %s\n" "$*"; }

# Install/reinstall OpenClaw gateway as a macOS LaunchAgent.
# Ensures the service starts at login and restarts on crash.
#
# Run from: openclaw/scripts/
# Usage: ./install-launchd.sh [--uninstall]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
PLIST_SRC="${SCRIPT_DIR}/../launchd/com.openclaw.gateway.plist"
PLIST_DEST="${HOME}/Library/LaunchAgents/com.openclaw.gateway.plist"
LOG_DIR="${HOME}/Library/Logs/openclaw"
LABEL="com.openclaw.gateway"

uninstall() {
    log "Unloading ${LABEL}..."
    launchctl unload "${PLIST_DEST}" 2>/dev/null || true
    rm -f "${PLIST_DEST}"
    log "Uninstalled."
}

create_log_dir() {
    mkdir -p "${LOG_DIR}"
    log "Log directory: ${LOG_DIR}"
}

update_username_in_plist() {
    local username
    username=$(id -un)
    local home_dir
    home_dir="${HOME}"

    log "Configuring plist for user: ${username} (${home_dir})"

    # Replace placeholder username with actual user
    sed \
        -e "s|/Users/michaelrlee01|${home_dir}|g" \
        "${PLIST_SRC}" > "${PLIST_DEST}"
    log "Plist written to ${PLIST_DEST}"
}

load_service() {
    log "Loading LaunchAgent..."
    launchctl unload "${PLIST_DEST}" 2>/dev/null || true
    launchctl load -w "${PLIST_DEST}"
    log "LaunchAgent loaded."
}

verify_service() {
    log "Verifying service status..."
    local status
    if launchctl list | grep -q "${LABEL}"; then
        status=$(launchctl list | grep "${LABEL}")
        log "Service running: ${status}"
    else
        log "WARNING: Service not found in launchctl list. Check plist syntax."
        log "  plutil -lint ${PLIST_DEST}"
        log "  log show --process OpenClaw --last 1m"
    fi
}

verify_node_path() {
    local node_path
    node_path=$(which node 2>/dev/null || echo "")
    if [[ -z "${node_path}" ]]; then
        log "ERROR: node not found in PATH."
        log "Install Node 22: brew install node@22"
        exit 1
    fi
    log "Node found at: ${node_path}"

    # Update plist with actual node path if different
    if [[ "${node_path}" != "/usr/local/bin/node" ]]; then
        log "Updating node path in plist to: ${node_path}"
        sed -i '' "s|/usr/local/bin/node|${node_path}|g" "${PLIST_DEST}"
    fi
}

main() {
    if [[ "${1:-}" == "--uninstall" ]]; then
        uninstall
        exit 0
    fi

    log "=== OpenClaw LaunchAgent Install (macOS) ==="

    create_log_dir
    update_username_in_plist
    verify_node_path
    load_service
    verify_service

    log ""
    log "DONE — OpenClaw gateway installed as LaunchAgent."
    log "It will start at login and restart on crash."
    log ""
    log "Useful commands:"
    log "  Status:  launchctl list | grep openclaw"
    log "  Restart: launchctl kickstart -k gui/\$(id -u)/${LABEL}"
    log "  Logs:    tail -f ${LOG_DIR}/gateway.log"
    log "  Errors:  tail -f ${LOG_DIR}/gateway.err"
    log "  Stop:    launchctl unload ${PLIST_DEST}"
}

main "$@"
