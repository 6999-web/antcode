#!/usr/bin/env bash
set -euo pipefail

IMAGE="${IMAGE:-agentserver-sandboxnode:latest}"
SERVICE_NAME="${SERVICE_NAME:-agentserver-sandboxnode-3}"
REMOTE_HOST="${REMOTE_HOST:-}"
REMOTE_USER="${REMOTE_USER:-ubuntu}"
REMOTE_DIR="${REMOTE_DIR:-/tmp}"
REMOTE_TAR="${REMOTE_TAR:-agentserver-sandboxnode-fixed.tar.gz}"

SANDBOX_NODE_ID="${SANDBOX_NODE_ID:-node-3}"
SANDBOX_NODE_TOKEN="${SANDBOX_NODE_TOKEN:-}"
SANDBOX_SERVER_URL="${SANDBOX_SERVER_URL:-}"
SANDBOX_NODE_INTERNAL_URL="${SANDBOX_NODE_INTERNAL_URL:-}"
SANDBOX_NODE_CAPACITY_CPU="${SANDBOX_NODE_CAPACITY_CPU:-8000}"
SANDBOX_NODE_CAPACITY_MEMORY="${SANDBOX_NODE_CAPACITY_MEMORY:-17179869184}"
AGENT_IMAGE="${AGENT_IMAGE:-agentserver-agent-course-pk:latest}"
OFFLINE_PACKS_HOST_DIR="${OFFLINE_PACKS_HOST_DIR:-/opt/antcode/packs}"
OFFLINE_PACKS_MOUNT_PATH="${OFFLINE_PACKS_MOUNT_PATH:-/opt/antcode/packs}"
OPENCODE_WEBUI="${OPENCODE_WEBUI:-pk}"
OPENCODE_CONFIG_CONTENT="${OPENCODE_CONFIG_CONTENT:-{\"provider\":{\"anthropic\":{\"options\":{\"baseURL\":\"http://llmproxy:8081/v1\"}}}}}"
PK_UI_DEV_MOUNT="${PK_UI_DEV_MOUNT:-false}"
PK_UI_DEV_DIST_DIR="${PK_UI_DEV_DIST_DIR:-}"
PK_UI_DEV_SERVE_UI_FILE="${PK_UI_DEV_SERVE_UI_FILE:-}"
PK_UI_DEV_SHARED_DIR="${PK_UI_DEV_SHARED_DIR:-}"
PK_UI_DEV_START_SCRIPT="${PK_UI_DEV_START_SCRIPT:-}"
PUBLISH_PORT="${PUBLISH_PORT:-8090}"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || fail "missing required command: $1"
}

need docker
need gzip
need scp
need ssh

[[ -n "$REMOTE_HOST" ]] || fail "set REMOTE_HOST, for example 175.27.234.153"
[[ -n "$SANDBOX_NODE_TOKEN" ]] || fail "set SANDBOX_NODE_TOKEN"
[[ -n "$SANDBOX_SERVER_URL" ]] || fail "set SANDBOX_SERVER_URL"
[[ -n "$SANDBOX_NODE_INTERNAL_URL" ]] || fail "set SANDBOX_NODE_INTERNAL_URL"

tmp_tar="/tmp/${REMOTE_TAR}"
remote="${REMOTE_USER}@${REMOTE_HOST}"
remote_path="${REMOTE_DIR%/}/${REMOTE_TAR}"

echo "Building ${IMAGE} via docker compose..."
docker compose build sandboxnode

echo "Exporting ${IMAGE} and ${AGENT_IMAGE} to ${tmp_tar}..."
docker save "$IMAGE" "$AGENT_IMAGE" | gzip > "$tmp_tar"
ls -lh "$tmp_tar"

echo "Copying image to ${remote}:${remote_path}..."
scp "$tmp_tar" "${remote}:${remote_path}"

echo "Restarting ${SERVICE_NAME} on ${remote}..."
ssh "$remote" \
  "SERVICE_NAME='$SERVICE_NAME' \
   REMOTE_TAR='$remote_path' \
   SANDBOX_NODE_ID='$SANDBOX_NODE_ID' \
   SANDBOX_NODE_TOKEN='$SANDBOX_NODE_TOKEN' \
   SANDBOX_SERVER_URL='$SANDBOX_SERVER_URL' \
   SANDBOX_NODE_INTERNAL_URL='$SANDBOX_NODE_INTERNAL_URL' \
   SANDBOX_NODE_CAPACITY_CPU='$SANDBOX_NODE_CAPACITY_CPU' \
   SANDBOX_NODE_CAPACITY_MEMORY='$SANDBOX_NODE_CAPACITY_MEMORY' \
   AGENT_IMAGE='$AGENT_IMAGE' \
   OFFLINE_PACKS_HOST_DIR='$OFFLINE_PACKS_HOST_DIR' \
   OFFLINE_PACKS_MOUNT_PATH='$OFFLINE_PACKS_MOUNT_PATH' \
   OPENCODE_WEBUI='$OPENCODE_WEBUI' \
   OPENCODE_CONFIG_CONTENT='$OPENCODE_CONFIG_CONTENT' \
   PK_UI_DEV_MOUNT='$PK_UI_DEV_MOUNT' \
   PK_UI_DEV_DIST_DIR='$PK_UI_DEV_DIST_DIR' \
   PK_UI_DEV_SERVE_UI_FILE='$PK_UI_DEV_SERVE_UI_FILE' \
   PK_UI_DEV_SHARED_DIR='$PK_UI_DEV_SHARED_DIR' \
   PK_UI_DEV_START_SCRIPT='$PK_UI_DEV_START_SCRIPT' \
   PUBLISH_PORT='$PUBLISH_PORT' \
   bash -s" <<'REMOTE_SCRIPT'
set -euo pipefail

docker rm -f "$SERVICE_NAME" >/dev/null 2>&1 || true
gunzip -c "$REMOTE_TAR" | docker load

docker run -d \
  --name "$SERVICE_NAME" \
  --restart unless-stopped \
  -p "${PUBLISH_PORT}:8090" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e SANDBOX_NODE_ID="$SANDBOX_NODE_ID" \
  -e SANDBOX_NODE_TOKEN="$SANDBOX_NODE_TOKEN" \
  -e SERVICE_NAME="$SERVICE_NAME" \
  -e SANDBOX_NODE_CONTAINER_NAME="$SERVICE_NAME" \
  -e SANDBOX_SERVER_URL="$SANDBOX_SERVER_URL" \
  -e SANDBOX_NODE_INTERNAL_URL="$SANDBOX_NODE_INTERNAL_URL" \
  -e SANDBOX_NODE_CAPACITY_CPU="$SANDBOX_NODE_CAPACITY_CPU" \
  -e SANDBOX_NODE_CAPACITY_MEMORY="$SANDBOX_NODE_CAPACITY_MEMORY" \
  -e AGENT_IMAGE="$AGENT_IMAGE" \
  -e OFFLINE_PACKS_HOST_DIR="$OFFLINE_PACKS_HOST_DIR" \
  -e OFFLINE_PACKS_MOUNT_PATH="$OFFLINE_PACKS_MOUNT_PATH" \
  -e OPENCODE_WEBUI="$OPENCODE_WEBUI" \
  -e OPENCODE_CONFIG_CONTENT="$OPENCODE_CONFIG_CONTENT" \
  -e PK_UI_DEV_MOUNT="$PK_UI_DEV_MOUNT" \
  -e PK_UI_DEV_DIST_DIR="$PK_UI_DEV_DIST_DIR" \
  -e PK_UI_DEV_SERVE_UI_FILE="$PK_UI_DEV_SERVE_UI_FILE" \
  -e PK_UI_DEV_SHARED_DIR="$PK_UI_DEV_SHARED_DIR" \
  -e PK_UI_DEV_START_SCRIPT="$PK_UI_DEV_START_SCRIPT" \
  agentserver-sandboxnode:latest

docker ps --filter "name=${SERVICE_NAME}"
docker image inspect agentserver-sandboxnode:latest --format '{{.Id}} {{.Created}}'
docker logs --tail=20 "$SERVICE_NAME"
REMOTE_SCRIPT

echo "Done. Verify with:"
echo "  curl -i http://${REMOTE_HOST}:${PUBLISH_PORT}/healthz"
