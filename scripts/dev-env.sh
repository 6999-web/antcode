#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="${ANTCODE_DEV_ENV:-${repo_root}/.env.development}"

if [[ ! -f "${env_file}" ]]; then
  env_file="${repo_root}/.env.development.example"
fi

set -a
# shellcheck source=/dev/null
source "${env_file}"
set +a

export ANTCODE_REPO_ROOT="${repo_root}"
export ANTCODE_DEV_ENV_FILE="${env_file}"

mkdir -p \
  "${repo_root}/.local/user-skills" \
  "${repo_root}/.local/releases" \
  "${repo_root}/manual-skills"
