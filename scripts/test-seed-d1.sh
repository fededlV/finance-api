#!/usr/bin/env bash
set -euo pipefail

# CLI guard tests for scripts/seed-d1.sh (never invokes wrangler against a real DB).

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPT="$REPO_ROOT/scripts/seed-d1.sh"

FAILURES=0

assert_exit_code() {
  local desc="$1"
  local expected_code="$2"
  shift 2

  local actual_code=0
  local output=""
  if output="$("$@" 2>&1)"; then
    actual_code=0
  else
    actual_code=$?
  fi

  if [[ "$actual_code" -ne "$expected_code" ]]; then
    echo "FAIL: $desc (expected exit $expected_code, got $actual_code)" >&2
    echo "  output: $output" >&2
    FAILURES=$((FAILURES + 1))
  fi
}

assert_exact_stdout() {
  local desc="$1"
  local expected="$2"
  shift 2

  local actual=""
  if ! actual="$("$@")"; then
    echo "FAIL: $desc (command exited non-zero)" >&2
    FAILURES=$((FAILURES + 1))
    return
  fi

  if [[ "$actual" != "$expected" ]]; then
    echo "FAIL: $desc" >&2
    echo "  expected: $expected" >&2
    echo "  actual:   $actual" >&2
    FAILURES=$((FAILURES + 1))
  fi
}

# S1: Strict argument validation & production hard-refusal (exit 2)
assert_exit_code "no arguments" 2 "$SCRIPT"
assert_exit_code "--env prod rejected" 2 "$SCRIPT" --env prod --dry-run
assert_exit_code "--env production rejected" 2 "$SCRIPT" --env production --dry-run
assert_exit_code "--env default rejected" 2 "$SCRIPT" --env default --dry-run
assert_exit_code "--env empty rejected" 2 "$SCRIPT" --env "" --dry-run
assert_exit_code "--env= empty rejected" 2 "$SCRIPT" --env= --dry-run
assert_exit_code "repeated --env rejected" 2 "$SCRIPT" --env local --env preview --dry-run
assert_exit_code "repeated --mode rejected" 2 "$SCRIPT" --env local --mode seed --mode reset --dry-run
assert_exit_code "invalid --mode rejected" 2 "$SCRIPT" --env local --mode drop --dry-run
assert_exit_code "--remote rejected" 2 "$SCRIPT" --env local --remote --dry-run
assert_exit_code "--preview rejected" 2 "$SCRIPT" --env local --preview --dry-run
assert_exit_code "--config rejected" 2 "$SCRIPT" --env local --config wrangler.toml --dry-run
assert_exit_code "--persist-to rejected" 2 "$SCRIPT" --env local --persist-to /tmp --dry-run
assert_exit_code "-y rejected" 2 "$SCRIPT" --env local -y --dry-run
assert_exit_code "positional arg rejected" 2 "$SCRIPT" --env local misfinanzas-db --dry-run
assert_exit_code "--i-know-this-wipes-preview with local rejected" 2 "$SCRIPT" --env local --i-know-this-wipes-preview --dry-run

# S2: Preview confirmation gate
assert_exit_code "preview seed without confirmation rejected" 2 "$SCRIPT" --env preview --dry-run
assert_exit_code "preview reset without confirmation rejected" 2 "$SCRIPT" --env preview --mode reset --dry-run

# S2: Preview exact dry-run outputs
assert_exact_stdout \
  "preview seed with confirmation" \
  "npx --no-install wrangler d1 execute misfinanzas-db-preview --config wrangler.toml --env preview --remote --file=src/db/seed.sql" \
  "$SCRIPT" --env preview --i-know-this-wipes-preview --dry-run

assert_exact_stdout \
  "preview reset with confirmation" \
  "npx --no-install wrangler d1 execute misfinanzas-db-preview --config wrangler.toml --env preview --remote --command \"DELETE FROM presupuestos; DELETE FROM gastos; DELETE FROM ingresos; DELETE FROM ahorros; DELETE FROM periodos; DELETE FROM sqlite_sequence WHERE name IN ('periodos','gastos','ingresos','ahorros','presupuestos');\"" \
  "$SCRIPT" --env preview --mode reset --i-know-this-wipes-preview --dry-run

assert_exact_stdout \
  "preview minimal without confirmation (INSERT OR IGNORE)" \
  "npx --no-install wrangler d1 execute misfinanzas-db-preview --config wrangler.toml --env preview --remote --file=seed.sql" \
  "$SCRIPT" --env preview --mode minimal --dry-run

# S2: Preview-vs-prod database_id collision & missing-ID refusal (isolated temp repo, never prints IDs)
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
mkdir -p "$TMP_DIR/scripts"
cp "$SCRIPT" "$TMP_DIR/scripts/seed-d1.sh"
chmod +x "$TMP_DIR/scripts/seed-d1.sh"
cat >"$TMP_DIR/wrangler.toml" <<'EOF'
[[d1_databases]]
binding = "financeDB"
database_name = "misfinanzas-db"
database_id = "FAKE_SAME_ID_12345"

[[env.preview.d1_databases]]
binding = "financeDB"
database_name = "misfinanzas-db-preview"
database_id = "FAKE_SAME_ID_12345"
EOF

COLLISION_CODE=0
COLLISION_OUT=""
if COLLISION_OUT="$("$TMP_DIR/scripts/seed-d1.sh" --env preview --i-know-this-wipes-preview --dry-run 2>&1)"; then
  COLLISION_CODE=0
else
  COLLISION_CODE=$?
fi

if [[ "$COLLISION_CODE" -ne 2 ]]; then
  echo "FAIL: preview database_id collision must exit 2 (got $COLLISION_CODE)" >&2
  FAILURES=$((FAILURES + 1))
fi

if [[ "$COLLISION_OUT" == *"FAKE_SAME_ID_12345"* ]]; then
  echo "FAIL: preview database_id collision output leaked database_id" >&2
  FAILURES=$((FAILURES + 1))
fi

cat >"$TMP_DIR/wrangler.toml" <<'EOF'
[[d1_databases]]
binding = "financeDB"
database_name = "misfinanzas-db"
database_id = "FAKE_PROD_ID_99999"
EOF
assert_exit_code "missing preview database_id rejected" 2 "$TMP_DIR/scripts/seed-d1.sh" --env preview --i-know-this-wipes-preview --dry-run

# S3: Exact local dry-run outputs & CLOUDFLARE_ENV immunity
assert_exact_stdout \
  "local seed dry-run (with CLOUDFLARE_ENV=production)" \
  "npx --no-install wrangler d1 execute misfinanzas-db-local --config wrangler.toml --env local --local --file=src/db/seed.sql" \
  env CLOUDFLARE_ENV=production "$SCRIPT" --env local --dry-run

assert_exact_stdout \
  "local minimal dry-run (--env=local --mode=minimal)" \
  "npx --no-install wrangler d1 execute misfinanzas-db-local --config wrangler.toml --env local --local --file=seed.sql" \
  "$SCRIPT" --env=local --mode=minimal --dry-run

assert_exact_stdout \
  "local reset dry-run" \
  "npx --no-install wrangler d1 execute misfinanzas-db-local --config wrangler.toml --env local --local --command \"DELETE FROM presupuestos; DELETE FROM gastos; DELETE FROM ingresos; DELETE FROM ahorros; DELETE FROM periodos; DELETE FROM sqlite_sequence WHERE name IN ('periodos','gastos','ingresos','ahorros','presupuestos');\"" \
  "$SCRIPT" --env local --mode reset --dry-run

if [[ "$FAILURES" -ne 0 ]]; then
  echo "seed-d1.sh guard tests failed: $FAILURES failure(s)." >&2
  exit 1
fi

echo "All scripts/seed-d1.sh guard tests passed."
