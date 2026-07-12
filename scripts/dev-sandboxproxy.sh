#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=dev-env.sh
source "${repo_root}/scripts/dev-env.sh"

cd "${repo_root}"
export LISTEN_ADDR="${LISTEN_ADDR:-:8082}"
echo "Starting local sandboxproxy on ${LISTEN_ADDR}"
exec "${repo_root}/scripts/dev-go-run.sh" run ./cmd/sandboxproxy
