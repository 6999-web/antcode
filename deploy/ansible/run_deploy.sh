#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INVENTORY="${INVENTORY:-${ROOT_DIR}/inventory.ini}"
PLAYBOOK="${PLAYBOOK:-${ROOT_DIR}/playbooks/deploy_nodes.yml}"

if ! command -v ansible-playbook >/dev/null 2>&1; then
  echo "ansible-playbook not found. Run ./install_requirements.sh first." >&2
  exit 1
fi

exec ansible-playbook -i "${INVENTORY}" "${PLAYBOOK}" "$@"
