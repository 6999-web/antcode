#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

usage() {
  cat <<'EOF'
Usage:
  scripts/cleanup-sandbox.sh <sandbox-id|short-id|container-name> [--yes] [--keep-services]

Default mode is dry-run. Add --yes to actually delete:
  - managed Docker sandbox container
  - sandbox home volume
  - workspace Docker volume(s)
  - sandbox/workspace DB records
  - related activity/audit/security/archive records

The script stops server and sandboxproxy while cleaning unless --keep-services is set.
EOF
}

psql_agentserver() {
  docker compose exec -T postgres psql -U agentserver -d agentserver "$@"
}

sql_literal() {
  local value="$1"
  printf "'%s'" "${value//\'/\'\'}"
}

dry_run=1
keep_services=0
target=""

for arg in "$@"; do
  case "$arg" in
    -h|--help)
      usage
      exit 0
      ;;
    --yes)
      dry_run=0
      ;;
    --keep-services)
      keep_services=1
      ;;
    *)
      if [[ -n "$target" ]]; then
        echo "ERROR: unexpected argument: $arg" >&2
        usage >&2
        exit 1
      fi
      target="$arg"
      ;;
  esac
done

if [[ -z "$target" ]]; then
  usage >&2
  exit 1
fi

cd "$ROOT_DIR"

lookup="${target#/}"
lookup="${lookup#cli-sandbox-}"
lookup_sql="$(sql_literal "$lookup")"

row="$(psql_agentserver -At -F $'\t' -c "select s.id,s.short_id,s.workspace_id,coalesce(u.email,''),coalesce(v.pvc_name,'') from sandboxes s left join users u on u.id=s.metadata->>'user_id' left join workspace_volumes v on v.workspace_id=s.workspace_id where s.id=${lookup_sql} or s.short_id=${lookup_sql} limit 1;")"

if [[ -n "$row" ]]; then
  IFS=$'\t' read -r sandbox_id short_id workspace_id email workspace_volume <<<"$row"
else
  sandbox_id="$lookup"
  short_id=""
  workspace_id=""
  email=""
  workspace_volume=""
fi

container_name="cli-sandbox-${sandbox_id}"
home_volume="cli-sandbox-${sandbox_id}-data"

declare -a volumes=()
if docker inspect "$container_name" >/tmp/agentserver-cleanup-inspect.json 2>/dev/null; then
  while IFS= read -r volume; do
    [[ -n "$volume" ]] && volumes+=("$volume")
  done < <(docker inspect "$container_name" --format '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}{{"\n"}}{{end}}{{end}}' | sort -u)
fi
rm -f /tmp/agentserver-cleanup-inspect.json

if [[ ${#volumes[@]} -eq 0 ]]; then
  volumes+=("$home_volume")
  [[ -n "$workspace_volume" ]] && volumes+=("$workspace_volume")
fi

echo "Cleanup target:"
echo "  sandbox_id:       $sandbox_id"
echo "  short_id:         ${short_id:-unknown}"
echo "  workspace_id:     ${workspace_id:-unknown}"
echo "  user:             ${email:-unknown}"
echo "  container:        $container_name"
echo "  volumes:          ${volumes[*]}"
echo

if [[ "$dry_run" -eq 1 ]]; then
  echo "Dry-run only. Re-run with --yes to delete these resources."
  exit 0
fi

if [[ "$keep_services" -eq 0 ]]; then
  docker compose stop server sandboxproxy
fi

docker rm -f "$container_name" >/dev/null 2>&1 || true

sandbox_sql="$(sql_literal "$sandbox_id")"
if [[ -n "$workspace_id" ]]; then
  workspace_sql="$(sql_literal "$workspace_id")"
  psql_agentserver -v ON_ERROR_STOP=1 -c "begin; delete from user_activity_logs where sandbox_id=${sandbox_sql} or workspace_id=${workspace_sql}; delete from user_audit_logs where sandbox_id=${sandbox_sql} or workspace_id=${workspace_sql}; delete from sandbox_security_events where sandbox_id=${sandbox_sql} or workspace_id=${workspace_sql}; delete from archive_jobs where sandbox_id=${sandbox_sql} or workspace_id=${workspace_sql}; delete from session_archives where sandbox_id=${sandbox_sql} or workspace_id=${workspace_sql}; delete from sandboxes where id=${sandbox_sql}; delete from workspaces where id=${workspace_sql}; commit;"
else
  psql_agentserver -v ON_ERROR_STOP=1 -c "begin; delete from user_activity_logs where sandbox_id=${sandbox_sql}; delete from user_audit_logs where sandbox_id=${sandbox_sql}; delete from sandbox_security_events where sandbox_id=${sandbox_sql}; delete from archive_jobs where sandbox_id=${sandbox_sql}; delete from session_archives where sandbox_id=${sandbox_sql}; delete from sandboxes where id=${sandbox_sql}; commit;"
fi

docker volume rm "${volumes[@]}" >/dev/null 2>&1 || true

if [[ "$keep_services" -eq 0 ]]; then
  docker compose up -d server sandboxproxy
fi

echo "Cleanup complete."
