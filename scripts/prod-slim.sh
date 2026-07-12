#!/usr/bin/env sh
set -eu

ROOT="${ANTCODE_ROOT:-$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)}"

echo "Production slimming for: $ROOT"
echo "Removing local development dependencies and generated binaries..."

rm -rf \
  "$ROOT/web/node_modules" \
  "$ROOT/course/pk-opencode-webui/app-prefixable/node_modules" \
  "$ROOT/opencode-bin" \
  "$ROOT/.pnpm-store"

echo
echo "Remaining top-level sizes:"
du -sh \
  "$ROOT/web" \
  "$ROOT/course/pk-opencode-webui" \
  "$ROOT/.local" 2>/dev/null || true

echo
echo "Docker usage:"
docker system df || true
