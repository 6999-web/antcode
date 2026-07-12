#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=dev-env.sh
source "${repo_root}/scripts/dev-env.sh"

cd "${repo_root}"
echo "Starting local llmproxy on ${LLMPROXY_LISTEN_ADDR:-:8081}"
exec "${repo_root}/scripts/dev-go-run.sh" run ./cmd/llmproxy
