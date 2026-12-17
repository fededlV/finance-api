#!/usr/bin/env bash
set -euo pipefail

# Self-tests for scripts/check-wrangler-db-isolation.sh.
# Uses synthetic fixtures with fake IDs only; never reads the real wrangler.toml.

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
GUARD="$REPO_ROOT/scripts/check-wrangler-db-isolation.sh"

SENTINEL="00000000-0000-4000-8000-000000000000"
PROD_ID="11111111-1111-4111-8111-111111111111"
PREVIEW_ID="22222222-2222-4222-8222-222222222222"
OTHER_ID="33333333-3333-4333-8333-333333333333"
HEX_ID="abcdefab-4444-4444-8444-abcdefabcdef"
HEX_ID_UPPER="ABCDEFAB-4444-4444-8444-ABCDEFABCDEF"
FIXTURE_IDS=("$PROD_ID" "$PREVIEW_ID" "$OTHER_ID" "$HEX_ID" "$HEX_ID_UPPER")

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

FAILURES=0

# write_fixture <file> <prod_id_line> <preview_id_line> <local_id_line> [extra]
# Each *_line argument is the full database_id line(s) for that section ("" omits it).
write_fixture() {
  local file="$1" prod_line="$2" preview_line="$3" local_line="$4" extra="${5:-}"
  cat >"$file" <<EOF
name = "fixture-api"

[[d1_databases]]
binding = "financeDB"
database_name = "fixture-db"
$prod_line

[[ratelimits]]
name = "AUTH_RATE_LIMITER"
namespace_id = "1001"

[env.preview]
name = "fixture-api-preview"

[[env.preview.d1_databases]]
binding = "financeDB"
database_name = "fixture-db-preview"
$preview_line

[env.local]
name = "fixture-api-local"

[[env.local.d1_databases]]
binding = "financeDB"
database_name = "fixture-db-local"
$local_line

[[env.local.ratelimits]]
name = "AUTH_RATE_LIMITER"
namespace_id = "1003"
$extra
EOF
}

id_line() {
  printf 'database_id = "%s"' "$1"
}

# run_case <desc> <expected_exit> <expected_message> <cmd...>
# <expected_message> is a fixed substring of the output; it may be "" only when <expected_exit> is 0.
# Runs from the current directory with an empty stdin (a guard that reads stdin by mistake fails instead of hanging);
# checks the exit code and that no fixture ID leaks.
run_case() {
  local desc="$1" expected="$2" message="$3"
  shift 3
  if [[ "$expected" -ne 0 && -z "$message" ]]; then
    echo "FAIL: $desc (a failing case must declare its expected message)" >&2
    FAILURES=$((FAILURES + 1))
  fi
  local output="" actual=0
  if output="$("$@" 2>&1 </dev/null)"; then actual=0; else actual=$?; fi

  if [[ "$actual" -ne "$expected" ]]; then
    echo "FAIL: $desc (expected exit $expected, got $actual)" >&2
    FAILURES=$((FAILURES + 1))
  fi

  if [[ -n "$message" ]] && ! grep -qF -- "$message" <<<"$output"; then
    echo "FAIL: $desc (output does not contain: $message)" >&2
    FAILURES=$((FAILURES + 1))
  fi

  local id
  for id in "${FIXTURE_IDS[@]}"; do
    if grep -qF -- "$id" <<<"$output"; then
      echo "FAIL: $desc (output leaked a fixture database_id)" >&2
      FAILURES=$((FAILURES + 1))
      break
    fi
  done

  LAST_OUTPUT="$output"
}

VALID="$WORK_DIR/valid.toml"
write_fixture "$VALID" "$(id_line "$PROD_ID")" "$(id_line "$PREVIEW_ID")" "$(id_line "$SENTINEL")"

run_case "valid fixture passes" 0 "" "$GUARD" --config "$VALID"
if [[ "$LAST_OUTPUT" != "wrangler.toml D1 isolation: OK" ]]; then
  echo "FAIL: valid fixture prints the OK line (got: $LAST_OUTPUT)" >&2
  FAILURES=$((FAILURES + 1))
fi

F="$WORK_DIR/comments.toml"
write_fixture "$F" "$(id_line "$PROD_ID") # production" "$(id_line "$PREVIEW_ID")" \
  "# database_id = \"$PROD_ID\"
  $(id_line "$SENTINEL")  # local-only sentinel"
run_case "commented-out id and trailing comments are ignored" 0 "" "$GUARD" --config "$F"

F="$WORK_DIR/unrelated.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$PREVIEW_ID")" "$(id_line "$SENTINEL")" \
  "
[[env.other.d1_databases]]
binding = \"financeDB\"
$(id_line "$PROD_ID")"
run_case "out-of-scope section is ignored" 0 "" "$GUARD" --config "$F"

mkdir -p "$WORK_DIR/sub/dir"
run_case "relative --config resolves against the caller directory" 0 "" \
  bash -c 'cd "$1/sub/dir" && "$2" --config ../../valid.toml' _ "$WORK_DIR" "$GUARD"

F="$WORK_DIR/local-eq-prod.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$PREVIEW_ID")" "$(id_line "$PROD_ID")"
run_case "env.local equal to production fails" 1 "env.local reuses the production database_id" "$GUARD" --config "$F"

F="$WORK_DIR/preview-eq-prod.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$PROD_ID")" "$(id_line "$SENTINEL")"
run_case "env.preview equal to production fails" 1 "env.preview reuses the production database_id" "$GUARD" --config "$F"

F="$WORK_DIR/local-eq-preview.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$PREVIEW_ID")" "$(id_line "$PREVIEW_ID")"
run_case "env.local equal to env.preview fails" 1 "env.local reuses the env.preview database_id" "$GUARD" --config "$F"

F="$WORK_DIR/local-non-sentinel.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$PREVIEW_ID")" "$(id_line "$OTHER_ID")"
run_case "env.local distinct but not the sentinel fails" 1 "env.local database_id is not the local-only sentinel" "$GUARD" --config "$F"

F="$WORK_DIR/missing-prod.toml"
write_fixture "$F" "" "$(id_line "$PREVIEW_ID")" "$(id_line "$SENTINEL")"
run_case "missing production database_id fails" 1 "production D1 binding has no database_id" "$GUARD" --config "$F"

F="$WORK_DIR/missing-preview.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" "" "$(id_line "$SENTINEL")"
run_case "missing env.preview database_id fails" 1 "env.preview D1 binding has no database_id" "$GUARD" --config "$F"

F="$WORK_DIR/missing-local.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$PREVIEW_ID")" ""
run_case "missing env.local database_id fails" 1 "env.local D1 binding has no database_id" "$GUARD" --config "$F"

F="$WORK_DIR/empty.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" 'database_id = ""' "$(id_line "$SENTINEL")"
run_case "empty database_id fails" 1 "env.preview D1 binding has an empty or not double-quoted database_id" "$GUARD" --config "$F"

F="$WORK_DIR/duplicate.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$PREVIEW_ID")" \
  "$(id_line "$SENTINEL")
$(id_line "$OTHER_ID")"
run_case "duplicate database_id in one section fails" 1 "env.local D1 binding declares database_id more than once" "$GUARD" --config "$F"

F="$WORK_DIR/single-quoted.toml"
write_fixture "$F" "database_id = '$PROD_ID'" "$(id_line "$PREVIEW_ID")" "$(id_line "$SENTINEL")"
run_case "single-quoted database_id fails closed" 1 "production D1 binding has an empty or not double-quoted database_id" "$GUARD" --config "$F"

F="$WORK_DIR/letter-case.toml"
write_fixture "$F" "$(id_line "$HEX_ID")" "$(id_line "$HEX_ID_UPPER")" "$(id_line "$SENTINEL")"
run_case "ids differing only in letter case fail" 1 "env.preview reuses the production database_id" "$GUARD" --config "$F"

cp "$VALID" "$WORK_DIR/a=b.toml"
run_case "relative file name containing = is read" 0 "" \
  bash -c 'cd "$1" && "$2" --config a=b.toml' _ "$WORK_DIR" "$GUARD"

# The sentinel as the production or preview id: only the pairwise comparisons can catch these.
F="$WORK_DIR/prod-is-sentinel.toml"
write_fixture "$F" "$(id_line "$SENTINEL")" "$(id_line "$PREVIEW_ID")" "$(id_line "$SENTINEL")"
run_case "production equal to the sentinel fails" 1 "env.local reuses the production database_id" "$GUARD" --config "$F"

F="$WORK_DIR/preview-is-sentinel.toml"
write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$SENTINEL")" "$(id_line "$SENTINEL")"
run_case "env.preview equal to the sentinel fails" 1 "env.local reuses the env.preview database_id" "$GUARD" --config "$F"

# preview_database_id is rejected in env.local and env.preview, whatever the key form or value.
F="$WORK_DIR/preview-key.toml"
for line in \
  "preview_database_id = \"$PROD_ID\"" \
  "\"preview_database_id\" = \"$PROD_ID\"" \
  "'preview_database_id' = \"$PROD_ID\"" \
  'preview_database_id = ""' \
  "preview_database_id = '$PROD_ID'" \
  "preview_database_id = $PROD_ID"; do
  write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$PREVIEW_ID")" "$(id_line "$SENTINEL")
$line"
  run_case "env.local rejects: ${line%%=*}(value form: ${line#*= })" 1 "env.local D1 binding must not set preview_database_id" "$GUARD" --config "$F"
  write_fixture "$F" "$(id_line "$PROD_ID")" "$(id_line "$PREVIEW_ID")
$line" "$(id_line "$SENTINEL")"
  run_case "env.preview rejects: ${line%%=*}(value form: ${line#*= })" 1 "env.preview D1 binding must not set preview_database_id" "$GUARD" --config "$F"
done

F="$WORK_DIR/preview-key-allowed.toml"
write_fixture "$F" "$(id_line "$PROD_ID")
preview_database_id = \"$OTHER_ID\"" "$(id_line "$PREVIEW_ID")
# preview_database_id = \"$PROD_ID\"" "$(id_line "$SENTINEL") # preview_database_id = \"$PROD_ID\"
migrations_table = \"preview_database_id = x\"" "
[[env.other.d1_databases]]
preview_database_id = \"$PROD_ID\""
run_case "preview_database_id in comments, values, production, or other sections is ignored" 0 "" "$GUARD" --config "$F"

run_case "unknown argument exits 2" 2 "Unknown argument" "$GUARD" --bogus
run_case "repeated --config exits 2" 2 "--config given more than once" "$GUARD" --config "$VALID" --config "$VALID"
run_case "--config without a value exits 2" 2 "--config requires a value" "$GUARD" --config
run_case "empty --config value exits 2" 2 "--config requires a value" "$GUARD" --config ""
run_case "nonexistent --config exits 2" 2 "Config file does not exist or is not readable" "$GUARD" --config "$WORK_DIR/does-not-exist.toml"

if [[ "$EUID" -eq 0 ]]; then
  echo "SKIP: unreadable --config case (running as root)"
else
  F="$WORK_DIR/unreadable.toml"
  cp "$VALID" "$F"
  chmod 000 "$F"
  run_case "unreadable --config exits 2" 2 "Config file does not exist or is not readable" "$GUARD" --config "$F"
fi

if [[ "$FAILURES" -gt 0 ]]; then
  echo "test-wrangler-db-isolation: $FAILURES failure(s)" >&2
  exit 1
fi

echo "test-wrangler-db-isolation: all cases passed"
