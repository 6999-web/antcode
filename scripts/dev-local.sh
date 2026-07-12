#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

"${repo_root}/scripts/dev-deps.sh"

pids=()
cleanup() {
  for pid in "${pids[@]:-}"; do
    kill "${pid}" >/dev/null 2>&1 || true
  done
}
trap cleanup INT TERM EXIT

run_bg() {
  local name="$1"
  shift
  echo "Starting ${name}..."
  "$@" &
  pids+=("$!")
}

run_bg llmproxy "${repo_root}/scripts/dev-llmproxy.sh"
run_bg sandboxproxy "${repo_root}/scripts/dev-sandboxproxy.sh"
run_bg server "${repo_root}/scripts/dev-server.sh"
run_bg web "${repo_root}/scripts/dev-web.sh"

cat <<'INFO'

Local development stack is starting.

Admin web:       http://127.0.0.1:5173
Agentserver API: http://127.0.0.1:8080
Sandbox proxy:  http://127.0.0.1:8082
LLM proxy:      http://127.0.0.1:8081

Press Ctrl+C to stop local Go/Vite processes.
PostgreSQL stays running; stop it with: make dev-deps-down

INFO

wait
