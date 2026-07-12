#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "usage: $0 <images.tar.gz> [more-images.tar.gz ...]" >&2
  exit 1
fi

for archive in "$@"; do
  if [[ ! -f "$archive" ]]; then
    echo "missing archive: $archive" >&2
    exit 1
  fi
  echo "loading $archive"
  gunzip -c "$archive" | docker load
done

