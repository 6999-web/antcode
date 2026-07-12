#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost}"
SANDBOX_A_ID="${SANDBOX_A_ID:-}"
SANDBOX_A_TOKEN="${SANDBOX_A_TOKEN:-}"
SANDBOX_B_ID="${SANDBOX_B_ID:-}"
SANDBOX_B_TOKEN="${SANDBOX_B_TOKEN:-}"
PREVIEW_PORT="${PREVIEW_PORT:-5173}"
REQUIRE_PREVIEW_OK="${REQUIRE_PREVIEW_OK:-false}"
SANDBOX_A_PREVIEW_CONTAINS="${SANDBOX_A_PREVIEW_CONTAINS:-}"
SANDBOX_B_PREVIEW_CONTAINS="${SANDBOX_B_PREVIEW_CONTAINS:-}"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || fail "missing required command: $1"
}

http_code() {
  curl -k -sS -o /dev/null -w "%{http_code}" "$@"
}

header_value() {
  awk -v name="$1" 'BEGIN { IGNORECASE = 1 } $0 ~ "^" name ":" { sub("^[^:]+:[[:space:]]*", ""); sub("\r$", ""); print; exit }' "$2"
}

auth_and_capture() {
  local sandbox_id="$1"
  local token="$2"
  local cookie_jar="$3"
  local headers_file="$4"

  local code
  code="$(http_code -D "$headers_file" -c "$cookie_jar" "${BASE_URL}/sandbox/${sandbox_id}/auth?token=${token}")"
  [[ "$code" == "302" ]] || fail "auth for sandbox ${sandbox_id} returned HTTP ${code}, expected 302"

  local location
  location="$(header_value Location "$headers_file")"
  [[ "$location" == /sandbox/"${sandbox_id}"/* ]] || fail "auth for sandbox ${sandbox_id} redirected to ${location:-<empty>}"

  local cookie_name="oc-token-${sandbox_id}"
  grep -q "$cookie_name" "$cookie_jar" || fail "auth for sandbox ${sandbox_id} did not set ${cookie_name}"
  echo "$location"
}

check_session() {
  local sandbox_id="$1"
  local location="$2"
  local cookie_jar="$3"
  local code

  code="$(http_code -b "$cookie_jar" "${BASE_URL}${location}")"
  [[ "$code" == "200" ]] || fail "session for sandbox ${sandbox_id} returned HTTP ${code}, expected 200"
}

check_cross_cookie_rejected() {
  local sandbox_id="$1"
  local location="$2"
  local wrong_cookie_jar="$3"
  local code

  code="$(http_code -b "$wrong_cookie_jar" "${BASE_URL}${location}")"
  [[ "$code" == "302" || "$code" == "401" || "$code" == "403" ]] || fail "cross-cookie request to sandbox ${sandbox_id} returned HTTP ${code}, expected rejection"
}

check_preview() {
  local sandbox_id="$1"
  local cookie_jar="$2"
  local expected_text="$3"
  local body_file="$4"
  local code

  code="$(http_code -b "$cookie_jar" "${BASE_URL}/sandbox/${sandbox_id}/preview/${PREVIEW_PORT}/")"
  if [[ "$REQUIRE_PREVIEW_OK" == "true" ]]; then
    [[ "$code" == "200" ]] || fail "preview for sandbox ${sandbox_id} returned HTTP ${code}, expected 200"
  else
    case "$code" in
      200|301|302|404|502|503) ;;
      *) fail "preview for sandbox ${sandbox_id} returned unexpected HTTP ${code}" ;;
    esac
  fi

  if [[ -n "$expected_text" ]]; then
    [[ "$code" == "200" ]] || fail "preview content check for sandbox ${sandbox_id} requires HTTP 200, got ${code}"
    curl -k -sS -b "$cookie_jar" -o "$body_file" "${BASE_URL}/sandbox/${sandbox_id}/preview/${PREVIEW_PORT}/"
    grep -qF "$expected_text" "$body_file" || fail "preview for sandbox ${sandbox_id} did not contain expected text: ${expected_text}"
  fi

  echo "OK preview route for ${sandbox_id} on port ${PREVIEW_PORT} (HTTP ${code})"
}

need curl
need awk
need grep
need mktemp

[[ -n "$SANDBOX_A_ID" ]] || fail "set SANDBOX_A_ID"
[[ -n "$SANDBOX_A_TOKEN" ]] || fail "set SANDBOX_A_TOKEN"

root_code="$(http_code "${BASE_URL}/")"
[[ "$root_code" == "200" ]] || fail "root ${BASE_URL}/ returned HTTP ${root_code}, expected 200"
echo "OK root route"

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

a_cookie="$tmpdir/a.cookie"
a_headers="$tmpdir/a.headers"
a_location="$(auth_and_capture "$SANDBOX_A_ID" "$SANDBOX_A_TOKEN" "$a_cookie" "$a_headers")"
check_session "$SANDBOX_A_ID" "$a_location" "$a_cookie"
echo "OK sandbox ${SANDBOX_A_ID} auth/session path"

check_preview "$SANDBOX_A_ID" "$a_cookie" "$SANDBOX_A_PREVIEW_CONTAINS" "$tmpdir/a.preview"

if [[ -n "$SANDBOX_B_ID" || -n "$SANDBOX_B_TOKEN" ]]; then
  [[ -n "$SANDBOX_B_ID" ]] || fail "set SANDBOX_B_ID when SANDBOX_B_TOKEN is set"
  [[ -n "$SANDBOX_B_TOKEN" ]] || fail "set SANDBOX_B_TOKEN when SANDBOX_B_ID is set"

  b_cookie="$tmpdir/b.cookie"
  b_headers="$tmpdir/b.headers"
  b_location="$(auth_and_capture "$SANDBOX_B_ID" "$SANDBOX_B_TOKEN" "$b_cookie" "$b_headers")"
  check_session "$SANDBOX_B_ID" "$b_location" "$b_cookie"
  check_preview "$SANDBOX_B_ID" "$b_cookie" "$SANDBOX_B_PREVIEW_CONTAINS" "$tmpdir/b.preview"
  check_cross_cookie_rejected "$SANDBOX_A_ID" "$a_location" "$b_cookie"
  check_cross_cookie_rejected "$SANDBOX_B_ID" "$b_location" "$a_cookie"
  echo "OK two-sandbox cookie isolation"
fi

echo "OK path routing verification complete"
