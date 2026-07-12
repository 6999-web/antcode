#!/usr/bin/env bash
set -euo pipefail

PACKAGE="${PACKAGE:-}"
WORK_DIR="${WORK_DIR:-/tmp/agentserver-sandboxnode-selfrestart}"
DOCKER_BIN="${DOCKER_BIN:-docker}"

SERVICE_NAME="${SERVICE_NAME:-agentserver-sandboxnode-${SANDBOX_NODE_ID:-node}}"
SANDBOX_NODE_ID="${SANDBOX_NODE_ID:-node-1}"
SANDBOX_NODE_TOKEN="${SANDBOX_NODE_TOKEN:-}"
SANDBOX_SERVER_URL="${SANDBOX_SERVER_URL:-}"
SANDBOX_NODE_INTERNAL_URL="${SANDBOX_NODE_INTERNAL_URL:-}"
SANDBOX_NODE_CAPACITY_CPU="${SANDBOX_NODE_CAPACITY_CPU:-8000}"
SANDBOX_NODE_CAPACITY_MEMORY="${SANDBOX_NODE_CAPACITY_MEMORY:-17179869184}"
AGENT_IMAGE="${AGENT_IMAGE:-agentserver-agent-course-pk:latest}"
OPENCODE_WEBUI="${OPENCODE_WEBUI:-pk}"
OPENCODE_CONFIG_CONTENT="${OPENCODE_CONFIG_CONTENT:-{\"provider\":{\"anthropic\":{\"options\":{\"baseURL\":\"http://llmproxy:8081/v1\"}}}}}"
PUBLISH_PORT="${PUBLISH_PORT:-8090}"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

[[ -n "${PACKAGE}" ]] || fail "set PACKAGE=/path/to/agentserver-sandboxnode-selfrestart-*.tar.gz"
[[ -f "${PACKAGE}" ]] || fail "package not found: ${PACKAGE}"
[[ -n "${SANDBOX_NODE_TOKEN}" ]] || fail "set SANDBOX_NODE_TOKEN"
[[ -n "${SANDBOX_SERVER_URL}" ]] || fail "set SANDBOX_SERVER_URL, for example http://82.156.117.174"
[[ -n "${SANDBOX_NODE_INTERNAL_URL}" ]] || fail "set SANDBOX_NODE_INTERNAL_URL, for example http://<node-public-ip>:8090"

rm -rf "${WORK_DIR}"
mkdir -p "${WORK_DIR}"
tar -xzf "${PACKAGE}" -C "${WORK_DIR}"

IMAGE_ARCHIVE="$(find "${WORK_DIR}" -type f \( -name 'agentserver-sandboxnode-images.tar.gz' -o -name 'agentserver-node-images.tar.gz' \) | head -n 1)"
[[ -n "${IMAGE_ARCHIVE}" ]] || fail "image archive not found in package"

echo "Loading sandboxnode image from ${IMAGE_ARCHIVE}..."
gunzip -c "${IMAGE_ARCHIVE}" | "${DOCKER_BIN}" load

echo "Recreating ${SERVICE_NAME}..."
"${DOCKER_BIN}" rm -f "${SERVICE_NAME}" >/dev/null 2>&1 || true
"${DOCKER_BIN}" run -d \
  --name "${SERVICE_NAME}" \
  --restart unless-stopped \
  -p "${PUBLISH_PORT}:8090" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e SANDBOX_NODE_ID="${SANDBOX_NODE_ID}" \
  -e SANDBOX_NODE_TOKEN="${SANDBOX_NODE_TOKEN}" \
  -e SERVICE_NAME="${SERVICE_NAME}" \
  -e SANDBOX_NODE_CONTAINER_NAME="${SERVICE_NAME}" \
  -e SANDBOX_SERVER_URL="${SANDBOX_SERVER_URL}" \
  -e SANDBOX_NODE_INTERNAL_URL="${SANDBOX_NODE_INTERNAL_URL}" \
  -e SANDBOX_NODE_CAPACITY_CPU="${SANDBOX_NODE_CAPACITY_CPU}" \
  -e SANDBOX_NODE_CAPACITY_MEMORY="${SANDBOX_NODE_CAPACITY_MEMORY}" \
  -e AGENT_IMAGE="${AGENT_IMAGE}" \
  -e OPENCODE_WEBUI="${OPENCODE_WEBUI}" \
  -e OPENCODE_CONFIG_CONTENT="${OPENCODE_CONFIG_CONTENT}" \
  agentserver-sandboxnode:latest

echo
"${DOCKER_BIN}" ps --filter "name=${SERVICE_NAME}" --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
echo
echo "Verify:"
echo "  curl -i ${SANDBOX_NODE_INTERNAL_URL%/}/healthz"
