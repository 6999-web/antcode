#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

PACK_ID="${PACK_ID:-fullstack-pk}"
TARGET_ROOT="${TARGET_ROOT:-${ROOT_DIR}/dist/offline-deps}"
PACK_DIR="${TARGET_ROOT}/packs/${PACK_ID}"
MANIFESTS_DIR="${TARGET_ROOT}/manifests"

NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
PIP_INDEX_URL="${PIP_INDEX_URL:-https://mirrors.cloud.tencent.com/pypi/simple}"
PIP_TRUSTED_HOST="${PIP_TRUSTED_HOST:-mirrors.cloud.tencent.com}"
PYTHON_BIN="${PYTHON_BIN:-python3}"
BUILD_NODE_DEPS="${BUILD_NODE_DEPS:-1}"
BUILD_PYTHON_VENV="${BUILD_PYTHON_VENV:-1}"

log() {
  printf '[build-deps-pack] %s\n' "$*"
}

log "using npm=$(npm --version 2>/dev/null || echo unavailable) python=$(${PYTHON_BIN} --version 2>/dev/null || echo unavailable)"

require_cmd() {
  local cmd="${1:-}"
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "missing required command: $cmd" >&2
    exit 1
  }
}

install_node_modules() {
  local rel="${1:-}"
  local dir="${PACK_DIR}/${rel}"
  [[ -f "${dir}/package.json" ]] || return 0
  log "installing node deps in ${rel}"
  rm -rf "${dir}/node_modules"
  (
    cd "$dir"
    export npm_config_registry="${NPM_REGISTRY}"
    export NPM_CONFIG_REGISTRY="${NPM_REGISTRY}"
    export npm_config_audit=false
    export npm_config_fund=false
    npm install
  )
}

build_python_venv() {
  local venv_dir="${PACK_DIR}/python-venv"
  require_cmd "$PYTHON_BIN"
  log "building python venv"
  rm -rf "$venv_dir"
  "$PYTHON_BIN" -m venv "$venv_dir"
  PIP_INDEX_URL="${PIP_INDEX_URL}" \
  PIP_TRUSTED_HOST="${PIP_TRUSTED_HOST}" \
  PIP_DISABLE_PIP_VERSION_CHECK=1 \
    "${venv_dir}/bin/pip" install --upgrade pip
  PIP_INDEX_URL="${PIP_INDEX_URL}" \
  PIP_TRUSTED_HOST="${PIP_TRUSTED_HOST}" \
  PIP_DISABLE_PIP_VERSION_CHECK=1 \
    "${venv_dir}/bin/pip" install -r "${PACK_DIR}/python/requirements.txt"
  make_python_venv_relocatable "$venv_dir"
}

make_python_venv_relocatable() {
  local venv_dir="${1:-}"
  local bin_dir="${venv_dir}/bin"
  local entry_dir="${bin_dir}/.antcode-entrypoints"
  local file name
  [[ -d "$bin_dir" ]] || return 0

  log "making python venv entrypoints relocatable"
  mkdir -p "$entry_dir"

  while IFS= read -r file; do
    [[ -f "$file" && -x "$file" ]] || continue
    name="$(basename "$file")"
    case "$name" in
      activate|activate.*|python|python[0-9]|python[0-9].*) continue ;;
    esac
    if head -n 1 "$file" | grep -q '^#!.*python'; then
      tail -n +2 "$file" > "${entry_dir}/${name}.py"
      cat > "$file" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
BIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$(cd "${BIN_DIR}/.." && pwd)"
ENTRY="${BIN_DIR}/.antcode-entrypoints/$(basename "$0").py"
PY_SITE="$(find "${VENV_DIR}/lib" -mindepth 2 -maxdepth 2 -type d -name site-packages | sort | head -n 1 || true)"
export VIRTUAL_ENV="${VENV_DIR}"
export PATH="${BIN_DIR}:${PATH}"
if [[ -n "${PY_SITE}" ]]; then
  export PYTHONPATH="${PY_SITE}${PYTHONPATH:+:${PYTHONPATH}}"
fi
exec /usr/bin/python3 -c 'import os, runpy, sys; entry=sys.argv[1]; sys.path=[p for p in sys.path if os.path.abspath(p or os.curdir) != os.path.abspath(os.path.dirname(entry))]; sys.argv=sys.argv[1:]; runpy.run_path(entry, run_name="__main__")' "${ENTRY}" "$@"
SH
      chmod 755 "$file" "${entry_dir}/${name}.py"
    fi
  done < <(find "$bin_dir" -maxdepth 1 -type f | sort)

  for name in python python3 python3.13; do
    rm -f "${bin_dir}/${name}"
    cat > "${bin_dir}/${name}" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
BIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$(cd "${BIN_DIR}/.." && pwd)"
PY_SITE="$(find "${VENV_DIR}/lib" -mindepth 2 -maxdepth 2 -type d -name site-packages | sort | head -n 1 || true)"
export VIRTUAL_ENV="${VENV_DIR}"
export PATH="${BIN_DIR}:${PATH}"
if [[ -n "${PY_SITE}" ]]; then
  export PYTHONPATH="${PY_SITE}${PYTHONPATH:+:${PYTHONPATH}}"
fi
exec /usr/bin/python3 "$@"
SH
    chmod 755 "${bin_dir}/${name}"
  done
}

rm -rf "$PACK_DIR"
mkdir -p "$PACK_DIR" "$MANIFESTS_DIR"

log "copying pack sources"
cp -R "${ROOT_DIR}/course/environments" "${PACK_DIR}/"
cp -R "${ROOT_DIR}/course/templates" "${PACK_DIR}/"
cp -R "${ROOT_DIR}/course/scripts" "${PACK_DIR}/"
cp -R "${ROOT_DIR}/course/python" "${PACK_DIR}/"
cp "${ROOT_DIR}/course/manifests/fullstack-pk.json" "${MANIFESTS_DIR}/fullstack-pk.json"
cp "${ROOT_DIR}/course/manifests/fullstack-pk.json" "${PACK_DIR}/manifest.json"
find "${PACK_DIR}/scripts" -type f -name '*' -exec chmod 755 {} +

if [[ "${BUILD_NODE_DEPS}" == "1" ]]; then
  require_cmd npm
  install_node_modules "environments/workspace"
  install_node_modules "environments/vite-react"
  install_node_modules "environments/fullstack/frontend"
  install_node_modules "templates/vite-react"
  install_node_modules "templates/fullstack/frontend"
fi

if [[ "${BUILD_PYTHON_VENV}" == "1" ]]; then
  build_python_venv
fi

if [[ -d "${ROOT_DIR}/course/pk-opencode-webui/app-prefixable/dist" ]]; then
  log "copying pk opencode ui dist"
  rm -rf "${PACK_DIR}/pk-ui-dist"
  cp -R "${ROOT_DIR}/course/pk-opencode-webui/app-prefixable/dist" "${PACK_DIR}/pk-ui-dist"
fi

log "deps pack ready at ${PACK_DIR}"
