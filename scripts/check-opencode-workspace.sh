#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECTS_DIR="/home/agent/projects"
WORKSPACE_DIR="/home/agent/projects/workspace"

usage() {
  cat <<'EOF'
Usage:
  scripts/check-opencode-workspace.sh
  scripts/check-opencode-workspace.sh <sandbox-id|short-id|container-name>

Checks an OpenCode sandbox for the single-machine workspace contract:
  - OpenCode process cwd is /home/agent/projects/workspace
  - workspace git root is /home/agent/projects/workspace
  - parent /home/agent/projects/.git is absent
  - session_diff files are visible
EOF
}

psql_agentserver() {
  docker compose exec -T postgres psql -U agentserver -d agentserver "$@"
}

list_sandboxes() {
  psql_agentserver -c "select s.short_id,s.id,s.status,s.workspace_id,u.email,s.created_at from sandboxes s left join users u on u.id=s.metadata->>'user_id' where s.type='opencode' order by s.created_at desc;"
}

resolve_sandbox_id() {
  local input="$1"
  input="${input#/}"
  input="${input#cli-sandbox-}"
  psql_agentserver -At -c "select id from sandboxes where id='${input}' or short_id='${input}' limit 1;"
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

if [[ $# -eq 0 ]]; then
  cd "$ROOT_DIR"
  echo "OpenCode sandboxes in database:"
  list_sandboxes
  echo
  echo "Managed Docker containers:"
  docker ps -a --filter label=managed-by=agentserver --format 'table {{.ID}}\t{{.Names}}\t{{.Status}}\t{{.CreatedAt}}'
  exit 0
fi

target="$1"
cd "$ROOT_DIR"
sandbox_id="$(resolve_sandbox_id "$target" | tr -d '[:space:]')"
if [[ -z "$sandbox_id" ]]; then
  target="${target#/}"
  target="${target#cli-sandbox-}"
  sandbox_id="$target"
fi

container_name="cli-sandbox-${sandbox_id}"
if ! docker inspect "$container_name" >/dev/null 2>&1; then
  echo "ERROR: container not found: $container_name" >&2
  exit 1
fi

echo "Checking $container_name"
echo

docker exec "$container_name" sh -lc '
set -eu
projects_dir="'"$PROJECTS_DIR"'"
workspace_dir="'"$WORKSPACE_DIR"'"

proc_cwd="$(readlink -f /proc/1/cwd 2>/dev/null || true)"
workspace_git_top="$(git -C "$workspace_dir" rev-parse --show-toplevel 2>/dev/null || true)"
parent_git_top="$(git -C "$projects_dir" rev-parse --show-toplevel 2>/dev/null || true)"

echo "process_cwd=$proc_cwd"
echo "workspace_git_top=$workspace_git_top"
echo "parent_git_top=$parent_git_top"
echo

echo "projects_dir:"
ls -la "$projects_dir" | sed -n "1,80p"
echo
echo "workspace_dir:"
ls -la "$workspace_dir" 2>/dev/null | sed -n "1,80p" || true
echo
echo "workspace_git_status:"
git -C "$workspace_dir" status --short 2>&1 | sed -n "1,80p" || true
echo
echo "session_diff_files:"
find /home/agent/.workspace-drive/.agentserver/users -path "*/data/opencode/storage/session_diff/*.json" -type f -printf "%s %p\n" 2>/dev/null | sort -nr | head -20 || true
echo

failed=0
if [ "$proc_cwd" != "$workspace_dir" ]; then
  echo "FAIL: process cwd is not $workspace_dir" >&2
  failed=1
fi
if [ "$workspace_git_top" != "$workspace_dir" ]; then
  echo "FAIL: workspace git root is not $workspace_dir" >&2
  failed=1
fi
if [ -d "$projects_dir/.git" ]; then
  echo "FAIL: parent .git still exists at $projects_dir/.git" >&2
  failed=1
fi

exit "$failed"
'
