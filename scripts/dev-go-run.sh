#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=dev-env.sh
source "${repo_root}/scripts/dev-env.sh"

if command -v go >/dev/null 2>&1; then
  exec go "$@"
fi

mkdir -p "${repo_root}/.local/go/pkg" "${repo_root}/.local/go/cache"

env_args=()
for key in \
  DATABASE_URL \
  LLMPROXY_DATABASE_URL \
  LLMPROXY_AGENTSERVER_URL \
  LLMPROXY_LISTEN_ADDR \
  LLMPROXY_URL \
  LLMPROXY_DEFAULT_MAX_RPD \
  ANTHROPIC_API_KEY \
  ANTHROPIC_AUTH_TOKEN \
  ANTHROPIC_BASE_URL \
  GEMINI_API_KEY \
  GEMINI_BASE_URL \
  BASE_DOMAIN \
  PUBLIC_REGISTRATION_ENABLED \
  PASSWORD_AUTH_ENABLED \
  AGENT_IMAGE \
  AGENT_NETWORK_MODE \
  AGENTSERVER_INTERNAL_URL \
  OPENCODE_WEBUI \
  OPENCODE_CONFIG_CONTENT \
  PK_UI_DEV_MOUNT \
  PK_UI_DEV_DIST_DIR \
  PK_UI_DEV_SERVE_UI_FILE \
  PK_UI_DEV_SHARED_DIR \
  PK_UI_DEV_START_SCRIPT \
  MANUAL_SKILLS_DIR \
  MANUAL_SKILLS_HOST_DIR \
  USER_SKILLS_PACKAGE_DIR \
  USER_SKILLS_PACKAGE_HOST_DIR \
  AGENTSERVER_RELEASE_DIR \
  LISTEN_ADDR \
  SANDBOX_NODE_ID \
  SANDBOX_NODE_TOKEN
do
  if [[ -v "${key}" ]]; then
    env_args+=("-e" "${key}")
  fi
done

echo "go not found on host; using docker.m.daocloud.io/library/golang:1.26-trixie"
exec docker run --rm \
  --network host \
  -v "${repo_root}:/app" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "${repo_root}/.local/go/pkg:/go/pkg" \
  -v "${repo_root}/.local/go/cache:/root/.cache/go-build" \
  -w /app \
  "${env_args[@]}" \
  docker.m.daocloud.io/library/golang:1.26-trixie \
  go "$@"
