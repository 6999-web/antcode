#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage:
  sudo bash deploy/node_install_from_package.sh \
    --node-id node-1 \
    --token <token> \
    --server-url http://81.70.202.191:8080 \
    --node-url http://82.156.244.102:8090

Optional:
  --docker-only
  --package /tmp/agentserver-node-offline.tar.gz
  --install-dir /opt/agentserver-node
  --port 8090
  --capacity-cpu 4000
  --capacity-memory 4294967296
  --agent-image agentserver-agent-course-pk:latest
    or --agent-image agentserver-agent-course-pk-office:latest
  --node-image agentserver-sandboxnode:latest
  --packs-root /opt/antcode/packs
  --packs-mount /opt/antcode/packs
  --webui pk
  --llm-url http://81.70.202.191:8081/v1
EOF
}

require_root() {
  if [[ "${EUID}" -ne 0 ]]; then
    echo "this script must run as root or with sudo" >&2
    exit 1
  fi
}

ensure_docker_running() {
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    return 0
  fi

  if command -v systemctl >/dev/null 2>&1; then
    if systemctl list-unit-files docker.service --no-legend 2>/dev/null | grep -q '^docker\.service'; then
      systemctl enable --now docker
    elif systemctl list-unit-files snap.docker.dockerd.service --no-legend 2>/dev/null | grep -q '^snap\.docker\.dockerd\.service'; then
      systemctl enable --now snap.docker.dockerd.service
    fi
  fi

  if command -v service >/dev/null 2>&1; then
    service docker start >/dev/null 2>&1 || true
  fi

  if ! command -v docker >/dev/null 2>&1; then
    echo "docker command is still unavailable after installation" >&2
    exit 1
  fi

  if ! docker info >/dev/null 2>&1; then
    echo "docker is installed but daemon is not reachable" >&2
    if command -v systemctl >/dev/null 2>&1; then
      systemctl list-unit-files | grep -E 'docker|containerd' >&2 || true
      systemctl status docker --no-pager >&2 || true
      systemctl status snap.docker.dockerd --no-pager >&2 || true
    fi
    exit 1
  fi
}

PACKAGE="/tmp/agentserver-node-offline.tar.gz"
INSTALL_DIR="/opt/agentserver-node"
PORT="8090"
CAPACITY_CPU="4000"
CAPACITY_MEMORY="4294967296"
AGENT_IMAGE="agentserver-agent-course-pk:latest"
NODE_IMAGE="agentserver-sandboxnode:latest"
PACKS_ROOT="/opt/antcode/packs"
PACKS_MOUNT="/opt/antcode/packs"
WEBUI="pk"
LLM_URL="http://81.70.202.191:8081/v1"

NODE_ID=""
TOKEN=""
SERVER_URL=""
NODE_URL=""
DOCKER_ONLY="0"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --docker-only)
      DOCKER_ONLY="1"
      shift 1
      ;;
    --node-id)
      NODE_ID="${2:-}"
      shift 2
      ;;
    --token)
      TOKEN="${2:-}"
      shift 2
      ;;
    --server-url)
      SERVER_URL="${2:-}"
      shift 2
      ;;
    --node-url)
      NODE_URL="${2:-}"
      shift 2
      ;;
    --package)
      PACKAGE="${2:-}"
      shift 2
      ;;
    --install-dir)
      INSTALL_DIR="${2:-}"
      shift 2
      ;;
    --port)
      PORT="${2:-}"
      shift 2
      ;;
    --capacity-cpu)
      CAPACITY_CPU="${2:-}"
      shift 2
      ;;
    --capacity-memory)
      CAPACITY_MEMORY="${2:-}"
      shift 2
      ;;
    --agent-image)
      AGENT_IMAGE="${2:-}"
      shift 2
      ;;
    --node-image)
      NODE_IMAGE="${2:-}"
      shift 2
      ;;
    --packs-root)
      PACKS_ROOT="${2:-}"
      shift 2
      ;;
    --packs-mount)
      PACKS_MOUNT="${2:-}"
      shift 2
      ;;
    --webui)
      WEBUI="${2:-}"
      shift 2
      ;;
    --llm-url)
      LLM_URL="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

require_root

if [[ "${DOCKER_ONLY}" != "1" ]]; then
  for value_name in NODE_ID TOKEN SERVER_URL NODE_URL; do
    if [[ -z "${!value_name}" ]]; then
      echo "missing required argument for ${value_name}" >&2
      usage >&2
      exit 1
    fi
  done
fi

if [[ ! -f "${PACKAGE}" ]]; then
  echo "package not found: ${PACKAGE}" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive

if ! command -v docker >/dev/null 2>&1; then
  apt-get update
  apt-get install -y docker.io
fi

apt-get update
apt-get install -y gzip curl ca-certificates
ensure_docker_running

if [[ "${DOCKER_ONLY}" == "1" ]]; then
  docker --version
  exit 0
fi

mkdir -p "${INSTALL_DIR}"
tar -xzf "${PACKAGE}" -C "${INSTALL_DIR}"

EXTRACT_DIR="${INSTALL_DIR}/node-offline"
IMAGE_ARCHIVE="${EXTRACT_DIR}/images/agentserver-node-images.tar.gz"
DEPS_ARCHIVE="${EXTRACT_DIR}/packs/antcode-deps-pack-offline.tar.gz"

if [[ ! -f "${IMAGE_ARCHIVE}" ]]; then
  echo "node image archive not found: ${IMAGE_ARCHIVE}" >&2
  exit 1
fi

gunzip -c "${IMAGE_ARCHIVE}" | docker load

mkdir -p "${PACKS_ROOT}"
if [[ -f "${DEPS_ARCHIVE}" ]]; then
  TARGET_ROOT="${PACKS_ROOT}" bash "${EXTRACT_DIR}/scripts/hydrate-deps-packs.sh" "${DEPS_ARCHIVE}"
fi

SERVICE_NAME="agentserver-sandboxnode-${NODE_ID}"

docker rm -f "${SERVICE_NAME}" >/dev/null 2>&1 || true
docker run -d \
  --name "${SERVICE_NAME}" \
  --restart unless-stopped \
  -p "${PORT}:8090" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e SANDBOX_NODE_ID="${NODE_ID}" \
  -e SANDBOX_NODE_TOKEN="${TOKEN}" \
  -e SANDBOX_SERVER_URL="${SERVER_URL}" \
  -e SANDBOX_NODE_INTERNAL_URL="${NODE_URL}" \
  -e SANDBOX_NODE_CAPACITY_CPU="${CAPACITY_CPU}" \
  -e SANDBOX_NODE_CAPACITY_MEMORY="${CAPACITY_MEMORY}" \
  -e AGENT_IMAGE="${AGENT_IMAGE}" \
  -e OFFLINE_PACKS_HOST_DIR="${PACKS_ROOT}" \
  -e OFFLINE_PACKS_MOUNT_PATH="${PACKS_MOUNT}" \
  -e OPENCODE_WEBUI="${WEBUI}" \
  -e OPENCODE_CONFIG_CONTENT="{\"provider\":{\"anthropic\":{\"options\":{\"baseURL\":\"${LLM_URL}\"}}}}" \
  "${NODE_IMAGE}"

HEALTH_URL="http://127.0.0.1:${PORT}/healthz"
for _ in $(seq 1 20); do
  if curl -fsS "${HEALTH_URL}" >/dev/null 2>&1; then
    curl -fsS "${HEALTH_URL}"
    exit 0
  fi
  sleep 3
done

docker logs --tail=120 "${SERVICE_NAME}" >&2 || true
exit 1
