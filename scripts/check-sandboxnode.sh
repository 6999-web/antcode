#!/usr/bin/env bash
set -euo pipefail

SERVICE_NAME="${SERVICE_NAME:-agentserver-sandboxnode}"
PUBLISH_PORT="${PUBLISH_PORT:-8090}"
AGENT_IMAGE="${AGENT_IMAGE:-agentserver-agent-course-pk:latest}"
NODE_IMAGE="${NODE_IMAGE:-agentserver-sandboxnode:latest}"
OFFLINE_PACKS_HOST_DIR="${OFFLINE_PACKS_HOST_DIR:-/opt/antcode/packs}"

echo "== docker =="
docker version --format 'client={{.Client.Version}} server={{.Server.Version}}'

echo "== images =="
docker image inspect "$NODE_IMAGE" --format 'OK {{.RepoTags}} {{.Id}} {{.Created}}'
docker image inspect "$AGENT_IMAGE" --format 'OK {{.RepoTags}} {{.Id}} {{.Created}}'

echo "== sandboxnode container =="
docker ps --filter "name=${SERVICE_NAME}" --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'

echo "== dependency packs =="
if [[ -d "${OFFLINE_PACKS_HOST_DIR}/packs" ]]; then
  find "${OFFLINE_PACKS_HOST_DIR}/packs" -mindepth 1 -maxdepth 1 -type d | sort
else
  echo "missing packs root: ${OFFLINE_PACKS_HOST_DIR}/packs" >&2
fi

echo "== healthz local =="
curl -fsS "http://127.0.0.1:${PUBLISH_PORT}/healthz"
echo

echo "== config hints =="
echo "SERVICE_NAME=${SERVICE_NAME}"
echo "PUBLISH_PORT=${PUBLISH_PORT}"
echo "AGENT_IMAGE=${AGENT_IMAGE}"
echo "NODE_IMAGE=${NODE_IMAGE}"
echo "OFFLINE_PACKS_HOST_DIR=${OFFLINE_PACKS_HOST_DIR}"
