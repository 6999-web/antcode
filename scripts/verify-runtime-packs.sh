#!/usr/bin/env bash
set -euo pipefail

TARGET_ROOT="${TARGET_ROOT:-/opt/antcode/packs}"
RUNTIME_IMAGE="${RUNTIME_IMAGE:-agentserver-agent-course-pk:latest}"

echo "checking runtime image: $RUNTIME_IMAGE"
docker image inspect "$RUNTIME_IMAGE" >/dev/null 2>&1 || {
  echo "runtime image missing: $RUNTIME_IMAGE" >&2
  exit 1
}

echo "checking dependency pack root: $TARGET_ROOT"
[[ -d "$TARGET_ROOT" ]] || {
  echo "dependency pack root missing: $TARGET_ROOT" >&2
  exit 1
}

[[ -d "$TARGET_ROOT/packs" ]] || {
  echo "dependency packs directory missing: $TARGET_ROOT/packs" >&2
  exit 1
}

echo "available packs:"
find "$TARGET_ROOT/packs" -mindepth 1 -maxdepth 1 -type d | sort

if [[ -d "$TARGET_ROOT/manifests" ]]; then
  echo "available manifests:"
  find "$TARGET_ROOT/manifests" -mindepth 1 -maxdepth 1 -type f | sort
fi

echo "runtime hints:"
echo "  default runtime: agentserver-agent-course-pk:latest"
echo "  office runtime:  agentserver-agent-course-pk-office:latest"
echo "  when a course needs document preview, load the office runtime image and switch RUNTIME_IMAGE / AGENT_IMAGE accordingly"
