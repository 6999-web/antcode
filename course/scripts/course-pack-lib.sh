#!/usr/bin/env bash

antcode_python_cmd() {
  local candidate resolved

  for candidate in /usr/bin/python3 /usr/local/bin/python3 /usr/bin/python /usr/local/bin/python; do
    if [[ -x "$candidate" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done

  for candidate in python3 python; do
    if ! command -v "$candidate" >/dev/null 2>&1; then
      continue
    fi
    resolved="$(command -v "$candidate")"
    if [[ "$resolved" == "/usr/local/bin/course-tool-shim" ]]; then
      continue
    fi
    printf '%s\n' "$resolved"
    return 0
  done

  return 1
}

antcode_trim() {
  local value="${1:-}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "$value"
}

antcode_print_pack_candidates() {
  local packs_root="${ANTCODE_PACKS_ROOT:-}"
  echo "/opt/antcode-course"
  if [[ -z "$packs_root" || ! -d "$packs_root" ]]; then
    return
  fi

  local csv value
  for csv in "${ANTCODE_DEPS_PACK_IDS:-}" "${ANTCODE_RUNTIME_PROFILE:-}" "${ANTCODE_OPTIONAL_TOOLS:-}"; do
    IFS=',' read -r -a parts <<< "$csv"
    for value in "${parts[@]}"; do
      value="$(antcode_trim "$value")"
      [[ -n "$value" ]] || continue
      echo "${packs_root%/}/packs/${value}"
    done
  done

  echo "${packs_root%/}/packs/legacy-default"
  if [[ -d "${packs_root%/}/packs" ]]; then
    find "${packs_root%/}/packs" -mindepth 1 -maxdepth 1 -type d | sort
  fi
}

antcode_selected_pack_dirs() {
  local packs_root="${ANTCODE_PACKS_ROOT:-}"
  [[ -n "$packs_root" && -d "$packs_root" ]] || return 0

  local csv value candidate
  for csv in "${ANTCODE_DEPS_PACK_IDS:-}" "${ANTCODE_RUNTIME_PROFILE:-}" "${ANTCODE_OPTIONAL_TOOLS:-}"; do
    IFS=',' read -r -a parts <<< "$csv"
    for value in "${parts[@]}"; do
      value="$(antcode_trim "$value")"
      [[ -n "$value" ]] || continue
      candidate="${packs_root%/}/packs/${value}"
      [[ -d "$candidate" ]] || continue
      printf '%s\n' "$candidate"
    done
  done
}

antcode_course_root() {
  local candidate
  while IFS= read -r candidate; do
    [[ -n "$candidate" ]] || continue
    if [[ -f "$candidate/environments/workspace/package.json" || -d "$candidate/templates" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done < <(antcode_selected_pack_dirs)

  while IFS= read -r candidate; do
    [[ -n "$candidate" ]] || continue
    if [[ -f "$candidate/environments/workspace/package.json" || -d "$candidate/templates" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done < <(antcode_print_pack_candidates)
  return 1
}

antcode_python_venv_root() {
  local course_root="${1:-}"
  if [[ -d "/opt/antcode-course/python-venv" ]]; then
    printf '%s\n' "/opt/antcode-course/python-venv"
    return 0
  fi
  if [[ -n "$course_root" && -d "$course_root/python-venv" ]]; then
    printf '%s\n' "$course_root/python-venv"
    return 0
  fi
  return 1
}

antcode_find_pack_tool() {
  local tool_name="${1:-}"
  local candidate
  [[ -n "$tool_name" ]] || return 1

  while IFS= read -r candidate; do
    [[ -n "$candidate" ]] || continue
    if [[ -x "$candidate/scripts/$tool_name" ]]; then
      printf '%s\n' "$candidate/scripts/$tool_name"
      return 0
    fi
    if [[ -f "$candidate/scripts/$tool_name" ]]; then
      printf '%s\n' "$candidate/scripts/$tool_name"
      return 0
    fi
  done < <(antcode_selected_pack_dirs)

  candidate="$(antcode_course_root || true)"
  if [[ -n "$candidate" && -f "$candidate/scripts/$tool_name" ]]; then
    printf '%s\n' "$candidate/scripts/$tool_name"
    return 0
  fi
  return 1
}

antcode_pack_manifest_path() {
  local pack_dir="${1:-}"
  local packs_root="${ANTCODE_PACKS_ROOT:-}"
  local manifest=""
  [[ -n "$pack_dir" ]] || return 1

  if [[ -n "$packs_root" ]]; then
    manifest="${packs_root%/}/manifests/$(basename "$pack_dir").json"
    if [[ -f "$manifest" ]]; then
      printf '%s\n' "$manifest"
      return 0
    fi
  fi
  if [[ -f "$pack_dir/manifest.json" ]]; then
    printf '%s\n' "$pack_dir/manifest.json"
    return 0
  fi
  return 1
}

antcode_pack_python_venv() {
  local pack_dir="${1:-}"
  local manifest python_cmd resolved
  manifest="$(antcode_pack_manifest_path "$pack_dir" || true)"
  [[ -n "$manifest" ]] || return 1
  python_cmd="$(antcode_python_cmd || true)"
  [[ -n "$python_cmd" ]] || return 1

  resolved="$("$python_cmd" - "$manifest" "$pack_dir" <<'PY'
import json
import pathlib
import sys

manifest = pathlib.Path(sys.argv[1])
pack_dir = pathlib.Path(sys.argv[2])
data = json.loads(manifest.read_text(encoding="utf-8"))
venv = str(data.get("python_venv", "")).strip()
if not venv:
    raise SystemExit(1)
path = (pack_dir / venv).resolve()
print(path)
PY
)"
  resolved="$(antcode_trim "$resolved")"
  [[ -n "$resolved" && -d "$resolved" ]] || return 1
  printf '%s\n' "$resolved"
}

antcode_manifest_workspace_links() {
  local pack_dir="${1:-}"
  local manifest python_cmd
  manifest="$(antcode_pack_manifest_path "$pack_dir" || true)"
  [[ -n "$manifest" ]] || return 0
  python_cmd="$(antcode_python_cmd || true)"
  [[ -n "$python_cmd" ]] || return 0

  "$python_cmd" - "$manifest" <<'PY'
import json
import sys

manifest = sys.argv[1]
data = json.load(open(manifest, "r", encoding="utf-8"))
for item in data.get("workspace_links", []):
    if not isinstance(item, dict):
        continue
    source = str(item.get("source", "")).strip()
    target = str(item.get("target", "")).strip()
    mode = str(item.get("mode", "")).strip() or "symlink_if_missing"
    if source and target:
        print("\t".join([source, target, mode]))
PY
}

antcode_manifest_health_checks() {
  local pack_dir="${1:-}"
  local manifest python_cmd
  manifest="$(antcode_pack_manifest_path "$pack_dir" || true)"
  [[ -n "$manifest" ]] || return 0
  python_cmd="$(antcode_python_cmd || true)"
  [[ -n "$python_cmd" ]] || return 0

  "$python_cmd" - "$manifest" <<'PY'
import json
import sys

manifest = sys.argv[1]
data = json.load(open(manifest, "r", encoding="utf-8"))
for item in data.get("health_checks", []):
    if not isinstance(item, dict):
        continue
    name = str(item.get("name", "")).strip()
    check_type = str(item.get("type", "")).strip()
    value = ""
    if check_type == "path_exists":
        value = str(item.get("path", "")).strip()
    elif check_type == "python_import":
        value = str(item.get("module", "")).strip()
    elif check_type == "node_import":
        value = str(item.get("module", "")).strip()
    if name and check_type and value:
        print("\t".join([name, check_type, value]))
PY
}

antcode_pack_init_hook() {
  local pack_dir="${1:-}"
  local manifest python_cmd relative
  manifest="$(antcode_pack_manifest_path "$pack_dir" || true)"
  [[ -n "$manifest" ]] || return 1
  python_cmd="$(antcode_python_cmd || true)"
  [[ -n "$python_cmd" ]] || return 1

  relative="$("$python_cmd" - "$manifest" <<'PY'
import json
import sys

manifest = sys.argv[1]
data = json.load(open(manifest, "r", encoding="utf-8"))
value = str(data.get("init_hook", "")).strip()
if value:
    print(value)
PY
)"
  relative="$(antcode_trim "$relative")"
  [[ -n "$relative" ]] || return 1
  printf '%s\n' "${pack_dir%/}/${relative}"
}

antcode_apply_pack_workspace_links() {
  local workspace="${1:-}"
  local pack_dir="${2:-}"
  local line source target mode src_path dest_path
  [[ -n "$workspace" && -n "$pack_dir" ]] || return 0

  while IFS=$'\t' read -r source target mode; do
    [[ -n "$source" && -n "$target" ]] || continue
    src_path="${pack_dir%/}/${source}"
    dest_path="${workspace%/}/${target}"
    if [[ ! -e "$src_path" ]]; then
      echo "workspace link source missing: ${src_path}" >&2
      return 1
    fi
    mkdir -p "$(dirname "$dest_path")"
    case "$mode" in
      copy_if_missing)
        [[ -e "$dest_path" ]] || cp "$src_path" "$dest_path"
        ;;
      copy)
        cp "$src_path" "$dest_path"
        ;;
      symlink)
        ln -sfn "$src_path" "$dest_path"
        ;;
      symlink_if_missing|*)
        [[ -e "$dest_path" ]] || ln -s "$src_path" "$dest_path"
        ;;
    esac
  done < <(antcode_manifest_workspace_links "$pack_dir")
}

antcode_run_pack_init_hook() {
  local pack_dir="${1:-}"
  local hook
  hook="$(antcode_pack_init_hook "$pack_dir" || true)"
  [[ -n "$hook" ]] || return 0
  if [[ ! -f "$hook" ]]; then
    echo "pack init hook missing: ${hook}" >&2
    return 1
  fi
  if [[ -x "$hook" ]]; then
    "$hook"
    return 0
  fi
  if command -v bash >/dev/null 2>&1; then
    bash "$hook"
    return 0
  fi
  sh "$hook"
}

antcode_selected_or_candidate_pack_dirs() {
  local pack_dir
  local seen=()

  while IFS= read -r pack_dir; do
    [[ -n "$pack_dir" ]] || continue
    printf '%s\n' "$pack_dir"
    seen+=("$pack_dir")
  done < <(antcode_selected_pack_dirs)

  while IFS= read -r pack_dir; do
    [[ -n "$pack_dir" ]] || continue
    case " ${seen[*]} " in
      *" ${pack_dir} "*) continue ;;
    esac
    printf '%s\n' "$pack_dir"
  done < <(antcode_print_pack_candidates)
}
