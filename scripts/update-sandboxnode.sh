#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:-status}"
INSTALL_DIR="${INSTALL_DIR:-/opt/agentserver-node}"
PACKAGE="${PACKAGE:-/tmp/agentserver-node-offline.tar.gz}"
SERVICE_NAME="${SERVICE_NAME:-agentserver-sandboxnode-${SANDBOX_NODE_ID:-node}}"
NODE_IMAGE="${NODE_IMAGE:-agentserver-sandboxnode:latest}"
AGENT_IMAGE="${AGENT_IMAGE:-agentserver-agent-course-pk:latest}"
PACKS_ROOT="${PACKS_ROOT:-/opt/antcode/packs}"

status() {
  docker ps --filter "name=${SERVICE_NAME}" --format '{{.Names}} {{.Image}} {{.Status}}' || true
  docker image inspect "${NODE_IMAGE}" --format 'node_image={{.Id}} {{.Created}}' 2>/dev/null || true
  docker image inspect "${AGENT_IMAGE}" --format 'agent_image={{.Id}} {{.Created}}' 2>/dev/null || true
  if [[ -d "${PACKS_ROOT}/packs" ]]; then
    find "${PACKS_ROOT}/packs" -mindepth 1 -maxdepth 1 -type d | sort
  fi
}

prepare() {
  test -f "${PACKAGE}"
  mkdir -p "${INSTALL_DIR}/previous"
  docker image inspect "${NODE_IMAGE}" --format '{{.Id}}' > "${INSTALL_DIR}/previous/node-image.id" 2>/dev/null || true
  docker image inspect "${AGENT_IMAGE}" --format '{{.Id}}' > "${INSTALL_DIR}/previous/agent-image.id" 2>/dev/null || true
  echo "prepared ${PACKAGE}"
}

apply() {
  prepare
  rm -rf "${INSTALL_DIR}/node-offline"
  tar -xzf "${PACKAGE}" -C "${INSTALL_DIR}"
  gunzip -c "${INSTALL_DIR}/node-offline/images/agentserver-node-images.tar.gz" | docker load
  if [[ -f "${INSTALL_DIR}/node-offline/packs/antcode-deps-pack-offline.tar.gz" ]]; then
    mkdir -p "${PACKS_ROOT}"
    TARGET_ROOT="${PACKS_ROOT}" bash "${INSTALL_DIR}/node-offline/scripts/hydrate-deps-packs.sh" \
      "${INSTALL_DIR}/node-offline/packs/antcode-deps-pack-offline.tar.gz"
  fi
  echo "images loaded; restart ${SERVICE_NAME} using the existing deployment command"
}

rollback() {
  echo "rollback metadata is recorded in ${INSTALL_DIR}/previous"
  status
}

case "${ACTION}" in
  prepare) prepare ;;
  apply) apply ;;
  rollback) rollback ;;
  status) status ;;
  *)
    echo "usage: $0 prepare|apply|rollback|status" >&2
    exit 2
    ;;
esac
