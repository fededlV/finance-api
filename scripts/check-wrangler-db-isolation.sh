#!/usr/bin/env bash
set -euo pipefail

# Static guard: the D1 database_id values in wrangler.toml must be pairwise distinct,
# and [env.local] must use the local-only sentinel so `--env local --remote` fails closed.
# env.local and env.preview must not set preview_database_id, which Wrangler uses as the database for `wrangler dev`.
# Never prints any database_id value. Must stay compatible with Bash 3.2 (stock macOS).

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

# Emits one "<section>\t<value>" line per database_id found in the three in-scope sections,
# and one "preview_key\t<section>" line per preview_database_id found in env.preview or env.local.
# Values are lowercased. Only double-quoted values are accepted; any other form is emitted as empty (fails closed).
# Supports one D1 binding per section.
EXTRACTED="$(awk '
  /^[[:space:]]*#/ { next }
  /^[[:space:]]*\[/ {
    header = $0
    sub(/[[:space:]]*#.*$/, "", header)
    gsub(/[[:space:]]/, "", header)
    if (header == "[[d1_databases]]") section = "production"
    else if (header == "[[env.preview.d1_databases]]") section = "env.preview"
    else if (header == "[[env.local.d1_databases]]") section = "env.local"
    else section = ""
    next
  }
  section ~ /^env/ && /^[[:space:]]*["\047]?preview_database_id["\047]?[[:space:]]*=/ {
    printf "preview_key\t%s\n", section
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

while IFS=$'\t' read -r kind section; do
  [[ "$kind" != "preview_key" ]] || fail "$section D1 binding must not set preview_database_id."
done <<<"$EXTRACTED"

# read_section_id <section>: validates the section's single database_id and stores it in SECTION_ID.
SECTION_ID=""
read_section_id() {
  local wanted="$1" count=0 section value
  SECTION_ID=""
  while IFS=$'\t' read -r section value; do
    [[ "$section" == "$wanted" ]] || continue
    count=$((count + 1))
    SECTION_ID="$value"
  done <<<"$EXTRACTED"
  [[ "$count" -ne 0 ]] || fail "$wanted D1 binding has no database_id."
  [[ "$count" -le 1 ]] || fail "$wanted D1 binding declares database_id more than once."
  [[ -n "$SECTION_ID" ]] || fail "$wanted D1 binding has an empty or not double-quoted database_id."
}

read_section_id production
PRODUCTION_ID="$SECTION_ID"
read_section_id env.preview
PREVIEW_ID="$SECTION_ID"
read_section_id env.local
LOCAL_ID="$SECTION_ID"

[[ "$LOCAL_ID" != "$PRODUCTION_ID" ]] || fail "env.local reuses the production database_id."
[[ "$PREVIEW_ID" != "$PRODUCTION_ID" ]] || fail "env.preview reuses the production database_id."
[[ "$LOCAL_ID" != "$PREVIEW_ID" ]] || fail "env.local reuses the env.preview database_id."
[[ "$LOCAL_ID" == "$SENTINEL" ]] || fail "env.local database_id is not the local-only sentinel."

echo "wrangler.toml D1 isolation: OK"
