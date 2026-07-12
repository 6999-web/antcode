#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=dev-env.sh
source "${repo_root}/scripts/dev-env.sh"

cd "${repo_root}/web"
echo "Starting admin web dev server on :${WEB_DEV_PORT:-5173}"
node_major=0
if command -v node >/dev/null 2>&1; then
  node_major="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
fi

if [[ "${node_major}" -ge 20 ]]; then
  if [[ ! -d node_modules ]]; then
    if command -v pnpm >/dev/null 2>&1; then
      pnpm install
    else
      bun install
    fi
  fi
  if command -v pnpm >/dev/null 2>&1; then
    exec pnpm dev --host 0.0.0.0 --port "${WEB_DEV_PORT:-5173}"
  fi
  exec bun run dev --host 0.0.0.0 --port "${WEB_DEV_PORT:-5173}"
fi

echo "Node.js >=20 is required for Vite; using docker.m.daocloud.io/library/node:25-slim"
exec docker run --rm \
  --network host \
  -v "${repo_root}:/app" \
  -w /app/web \
  -e "WEB_DEV_PORT=${WEB_DEV_PORT:-5173}" \
  docker.m.daocloud.io/library/node:25-slim \
  sh -lc 'if ! command -v pnpm >/dev/null 2>&1; then npm install -g pnpm; fi && if [ ! -d node_modules ]; then pnpm install --config.dangerously-allow-all-builds=true; fi && pnpm rebuild esbuild --config.dangerously-allow-all-builds=true && pnpm dev --host 0.0.0.0 --port "$WEB_DEV_PORT"'
