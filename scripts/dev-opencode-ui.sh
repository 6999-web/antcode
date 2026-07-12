#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=dev-env.sh
source "${repo_root}/scripts/dev-env.sh"

cd "${repo_root}/course/pk-opencode-webui/app-prefixable"

echo "Starting standalone OpenCode UI dev server on :${PK_UI_DEV_PORT:-3000}"
echo "API_URL defaults to http://127.0.0.1:4096; use this while an OpenCode sandbox API is running."
if ! command -v bun >/dev/null 2>&1; then
  echo "bun not found; using docker.m.daocloud.io/oven/bun:1.3.10"
  exec docker run --rm \
    --network host \
    -v "${repo_root}:/app" \
    -w /app/course/pk-opencode-webui/app-prefixable \
    -e "API_URL=${PK_UI_DEV_API_URL:-http://127.0.0.1:4096}" \
    -e "PORT=${PK_UI_DEV_PORT:-3000}" \
    docker.m.daocloud.io/oven/bun:1.3.10 \
    sh -lc 'if [ ! -d node_modules ]; then bun install; fi && bun run dev'
fi

if [[ ! -d node_modules ]]; then
  bun install
fi

API_URL="${PK_UI_DEV_API_URL:-http://127.0.0.1:4096}" \
PORT="${PK_UI_DEV_PORT:-3000}" \
exec bun run dev
