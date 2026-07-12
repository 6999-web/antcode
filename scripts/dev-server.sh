#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=dev-env.sh
source "${repo_root}/scripts/dev-env.sh"

cd "${repo_root}"
echo "Starting local agentserver API on :${AGENTSERVER_PORT:-8080}"
echo "Using ${ANTCODE_DEV_ENV_FILE}"
exec "${repo_root}/scripts/dev-go-run.sh" run . serve \
  --backend "${AGENTSERVER_BACKEND:-docker}" \
  --port "${AGENTSERVER_PORT:-8080}" \
  --agent-image "${AGENT_IMAGE:-agentserver-agent-course-pk:latest}"
