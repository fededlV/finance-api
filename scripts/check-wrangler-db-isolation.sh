#!/usr/bin/env bash
set -euo pipefail

# Static guard: the D1 database_id values in wrangler.toml must be pairwise distinct,
# and [env.local] must use the local-only sentinel so `--env local --remote` fails closed.
# Never prints any database_id value.

SENTINEL="00000000-0000-4000-8000-000000000000"

usage_fail() {
  echo "Error: $1" >&2
  echo "Usage: ./scripts/check-wrangler-db-isolation.sh [--config <path>]" >&2
  exit 2
}

fail() {
  echo "wrangler.toml D1 isolation: FAILED: $1" >&2
  exit 1
}

CONFIG=""
CONFIG_SET=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --config)
      [[ "$CONFIG_SET" -eq 0 ]] || usage_fail "--config given more than once."
      [[ $# -ge 2 && -n "$2" ]] || usage_fail "--config requires a value."
      CONFIG="$2"
      CONFIG_SET=1
      shift 2
      ;;
    *)
      usage_fail "Unknown argument."
      ;;
  esac
done

if [[ "$CONFIG_SET" -eq 0 ]]; then
  REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
  CONFIG="$REPO_ROOT/wrangler.toml"
fi

# A relative --config is resolved against the caller's working directory (no cd happens above).
[[ -f "$CONFIG" && -r "$CONFIG" ]] || usage_fail "Config file does not exist or is not readable."

# Emits one "<section>\t<value>" line per database_id found in the three in-scope sections.
# Values are lowercased. Only double-quoted values are accepted; any other form is emitted as empty (fails closed).
# Supports one D1 binding per section.
EXTRACTED="$(awk '
  /^[[:space:]]*#/ { next }
  /^[[:space:]]*\[/ {
    header = $0
    sub(/[[:space:]]*#.*$/, "", header)
    gsub(/[[:space:]]/, "", header)
    if (header == "[[d1_databases]]") section = "production"
    else if (header == "[[env.preview.d1_databases]]") section = "preview"
    else if (header == "[[env.local.d1_databases]]") section = "local"
    else section = ""
    next
  }
  section != "" && /^[[:space:]]*database_id[[:space:]]*=/ {
    value = ""
    rest = $0
    sub(/^[[:space:]]*database_id[[:space:]]*=[[:space:]]*/, "", rest)
    if (match(rest, /^"[^"]*"/)) value = tolower(substr(rest, 2, RLENGTH - 2))
    printf "%s\t%s\n", section, value
  }
' <"$CONFIG")"

declare -A COUNT=([production]=0 [preview]=0 [local]=0)
declare -A VALUE=()
while IFS=$'\t' read -r section value; do
  [[ -n "$section" ]] || continue
  COUNT[$section]=$((COUNT[$section] + 1))
  VALUE[$section]="$value"
done <<<"$EXTRACTED"

for section in production preview local; do
  case "${COUNT[$section]}" in
    0) fail "$section D1 binding has no database_id." ;;
    1) ;;
    *) fail "$section D1 binding declares database_id more than once." ;;
  esac
  [[ -n "${VALUE[$section]}" ]] || fail "$section D1 binding has an empty database_id."
done

[[ "${VALUE[local]}" != "${VALUE[production]}" ]] || fail "env.local reuses the production database_id."
[[ "${VALUE[preview]}" != "${VALUE[production]}" ]] || fail "env.preview reuses the production database_id."
[[ "${VALUE[local]}" != "${VALUE[preview]}" ]] || fail "env.local reuses the env.preview database_id."
[[ "${VALUE[local]}" == "$SENTINEL" ]] || fail "env.local database_id is not the local-only sentinel."

echo "wrangler.toml D1 isolation: OK"
