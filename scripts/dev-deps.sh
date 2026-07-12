#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=dev-env.sh
source "${repo_root}/scripts/dev-env.sh"

echo "Starting local development dependencies with ${ANTCODE_DEV_ENV_FILE}"
docker compose -f "${repo_root}/docker-compose.dev.yml" --env-file "${ANTCODE_DEV_ENV_FILE}" up -d
docker compose -f "${repo_root}/docker-compose.dev.yml" --env-file "${ANTCODE_DEV_ENV_FILE}" ps
