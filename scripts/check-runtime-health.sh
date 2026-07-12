#!/usr/bin/env bash
set -euo pipefail

MAIN_URL="${MAIN_URL:-http://119.45.153.133}"
NODE_URL="${NODE_URL:-http://175.27.234.153:8090}"
NODE_ID="${NODE_ID:-node-3}"
SANDBOX_ID="${SANDBOX_ID:-}"
SANDBOX_NODE_TOKEN="${SANDBOX_NODE_TOKEN:-}"
OPENCODE_BASIC_AUTH="${OPENCODE_BASIC_AUTH:-}"
OPENCODE_PORT="${OPENCODE_PORT:-4096}"

failures=0

check() {
  local name="$1"
  shift
  echo "==> ${name}"
  if "$@"; then
    echo "OK: ${name}"
  else
    echo "FAIL: ${name}" >&2
    failures=$((failures + 1))
  fi
  echo
}

check_main_health() {
  curl -fsS --max-time 5 "${MAIN_URL}/healthz" >/dev/null
}

check_node_health() {
  curl -fsS --max-time 5 "${NODE_URL}/healthz" >/dev/null
}

check_caddy_internal_api_gate() {
  local code
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "${MAIN_URL}/api/internal/sandbox-nodes/${NODE_ID}/heartbeat")"
  test "$code" = "404"
}

check_db_node_capacity() {
  docker compose exec -T postgres psql -U agentserver -d agentserver -c \
    "SELECT id,status,capacity_cpu,used_cpu,(capacity_cpu-used_cpu) AS free_cpu,capacity_memory,used_memory,(capacity_memory-used_memory) AS free_memory,last_heartbeat_at FROM sandbox_nodes ORDER BY id;"
}

check_opencode_health() {
  if [[ -z "$SANDBOX_ID" || -z "$SANDBOX_NODE_TOKEN" || -z "$OPENCODE_BASIC_AUTH" ]]; then
    echo "Skipping OpenCode proxy check; set SANDBOX_ID, SANDBOX_NODE_TOKEN, and OPENCODE_BASIC_AUTH."
    return 0
  fi
  curl -fsS --max-time 10 \
    -H "X-Sandbox-Node-Token: ${SANDBOX_NODE_TOKEN}" \
    -H "Authorization: Basic ${OPENCODE_BASIC_AUTH}" \
    "${NODE_URL}/v1/sandboxes/${SANDBOX_ID}/proxy/${OPENCODE_PORT}/global/health" >/dev/null
}

check "main health" check_main_health
check "remote node health" check_node_health
check "caddy internal API gate" check_caddy_internal_api_gate
check "database node capacity" check_db_node_capacity
check "opencode proxy health" check_opencode_health

if [[ "$failures" -gt 0 ]]; then
  echo "${failures} check(s) failed." >&2
  exit 1
fi

echo "All runtime checks passed."
