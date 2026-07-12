#!/usr/bin/env bash
set -euo pipefail

TARGET_ROOT="${TARGET_ROOT:-/opt/antcode/packs}"

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <deps-pack.tar.gz> [more-deps-pack.tar.gz ...]" >&2
  exit 1
fi

if ! mkdir -p "$TARGET_ROOT" 2>/dev/null; then
  echo "cannot create TARGET_ROOT=$TARGET_ROOT" >&2
  echo "set TARGET_ROOT to a writable directory, for example:" >&2
  echo "  TARGET_ROOT=\$PWD/.local/packs $0 <deps-pack.tar.gz>" >&2
  exit 1
fi

for archive in "$@"; do
  if [[ ! -f "$archive" ]]; then
    echo "missing deps pack: $archive" >&2
    exit 1
  fi
  workdir="$(mktemp -d)"
  trap 'rm -rf "$workdir"' EXIT
  echo "extracting $archive"
  tar -xzf "$archive" -C "$workdir"

  mkdir -p "$TARGET_ROOT/packs" "$TARGET_ROOT/manifests"

  while IFS= read -r packs_dir; do
    while IFS= read -r pack_dir; do
      pack_name="$(basename "$pack_dir")"
      rm -rf "$TARGET_ROOT/packs/$pack_name"
      cp -R "$pack_dir" "$TARGET_ROOT/packs/$pack_name"
      if [[ -d "$TARGET_ROOT/packs/$pack_name/scripts" ]]; then
        find "$TARGET_ROOT/packs/$pack_name/scripts" -type f -exec chmod 755 {} +
      fi
    done < <(find "$packs_dir" -mindepth 1 -maxdepth 1 -type d | sort)
  done < <(find "$workdir" -type d -name packs | sort)

  while IFS= read -r manifests_dir; do
    while IFS= read -r manifest_file; do
      cp "$manifest_file" "$TARGET_ROOT/manifests/$(basename "$manifest_file")"
    done < <(find "$manifests_dir" -mindepth 1 -maxdepth 1 -type f -name '*.json' | sort)
  done < <(find "$workdir" -type d -name manifests | sort)

  if ! find "$workdir" -type d -name packs | grep -q .; then
    legacy_dir="$(find "$workdir" -path '*/deps' -type d | head -n 1 || true)"
    if [[ -n "$legacy_dir" ]]; then
      rm -rf "$TARGET_ROOT/packs/legacy-default"
      mkdir -p "$TARGET_ROOT/packs/legacy-default"
      cp -R "$legacy_dir"/. "$TARGET_ROOT/packs/legacy-default/"
    fi
  fi

  rm -rf "$workdir"
  trap - EXIT
done
