#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <user@server-ip> [remote-dir]"
  echo "Example: $0 root@1.2.3.4 /root/ai-hot-monitor"
  exit 1
fi

TARGET="$1"
REMOTE_DIR="${2:-/root/ai-hot-monitor}"
LOCAL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "Deploying from: ${LOCAL_DIR}"
echo "Deploying to:   ${TARGET}:${REMOTE_DIR}"

ssh "${TARGET}" "mkdir -p '${REMOTE_DIR}'"

rsync -az --delete \
  --exclude ".DS_Store" \
  --exclude "node_modules" \
  --exclude "reports/*.tmp" \
  "${LOCAL_DIR}/" "${TARGET}:${REMOTE_DIR}/"

ssh "${TARGET}" "cd '${REMOTE_DIR}' && \
  if ! command -v node >/dev/null 2>&1; then \
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - && yum install -y nodejs; \
  fi && \
  if ! command -v pm2 >/dev/null 2>&1; then npm install -g pm2; fi && \
  npm install --omit=dev && \
  pm2 startOrReload ecosystem.config.cjs --update-env && \
  pm2 save"

echo "Deployment finished."
echo "On the server, run this once to enable boot startup if you have not done it:"
echo "  pm2 startup systemd"
