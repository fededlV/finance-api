#!/usr/bin/env bash
set -euo pipefail

# Guarded D1 seeding wrapper for finance-api.
# Production (misfinanzas-db) is never a valid target.

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

# Prevent caller environment variables from overriding --env.
unset CLOUDFLARE_ENV

usage() {
  cat <<'EOF'
Usage: ./scripts/seed-d1.sh --env <local|preview> [--mode <seed|reset|minimal>] [--i-know-this-wipes-preview] [--dry-run]

Options:
  --env <local|preview>       Target environment (required; production is strictly forbidden)
  --mode <seed|reset|minimal> Action mode (default: seed)
  --i-know-this-wipes-preview Required confirmation when running seed or reset on preview
  --dry-run                   Print the exact wrangler command without executing it
  -h, --help                  Show this help message
EOF
}

fail() {
  echo "Error: $1" >&2
  exit 2
}

TARGET_ENV=""
ENV_SET=0
MODE="seed"
MODE_SET=0
CONFIRM_PREVIEW=0
DRY_RUN=0

if [[ $# -eq 0 ]]; then
  fail "Missing required --env <local|preview> flag."
fi

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env)
      [[ $ENV_SET -eq 0 ]] || fail "Repeated --env flag is not allowed."
      [[ $# -ge 2 ]] || fail "Missing value for --env."
      TARGET_ENV="$2"
      ENV_SET=1
      shift 2
      ;;
    --env=*)
      [[ $ENV_SET -eq 0 ]] || fail "Repeated --env flag is not allowed."
      TARGET_ENV="${1#--env=}"
      ENV_SET=1
      shift
      ;;
    --mode)
      [[ $MODE_SET -eq 0 ]] || fail "Repeated --mode flag is not allowed."
      [[ $# -ge 2 ]] || fail "Missing value for --mode."
      MODE="$2"
      MODE_SET=1
      shift 2
      ;;
    --mode=*)
      [[ $MODE_SET -eq 0 ]] || fail "Repeated --mode flag is not allowed."
      MODE="${1#--mode=}"
      MODE_SET=1
      shift
      ;;
    --i-know-this-wipes-preview)
      CONFIRM_PREVIEW=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      fail "Unsupported or forbidden argument: $1"
      ;;
  esac
done

[[ $ENV_SET -eq 1 ]] || fail "Missing required --env <local|preview> flag."

case "$TARGET_ENV" in
  local|preview) ;;
  *)
    fail "Refusing target environment '$TARGET_ENV'. Only 'local' or 'preview' are allowed."
    ;;
esac

case "$MODE" in
  seed|reset|minimal) ;;
  *)
    fail "Invalid --mode '$MODE'. Expected: seed, reset, or minimal."
    ;;
esac

if [[ "$TARGET_ENV" == "local" && $CONFIRM_PREVIEW -eq 1 ]]; then
  fail "--i-know-this-wipes-preview cannot be used with --env local."
fi

if [[ "$TARGET_ENV" == "preview" && ( "$MODE" == "seed" || "$MODE" == "reset" ) && $CONFIRM_PREVIEW -ne 1 ]]; then
  fail "Refusing destructive '$MODE' on preview without --i-know-this-wipes-preview."
fi

verify_preview_db_separation() {
  local config_file="wrangler.toml"
  [[ -f "$config_file" ]] || fail "Missing $config_file in repository root."

  if ! awk '
    BEGIN { section = ""; prod_id = ""; preview_id = "" }
    {
      line = $0
      sub(/#.*/, "", line)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", line)
      if (line == "") next
      if (line ~ /^\[/) {
        section = line
        next
      }
      if (line ~ /^database_id[[:space:]]*=/) {
        val = line
        sub(/^database_id[[:space:]]*=[[:space:]]*/, "", val)
        gsub(/^"|"$/, "", val)
        gsub(/^'\''|'\''$/, "", val)
        if (section == "[[d1_databases]]" && prod_id == "") {
          prod_id = val
        } else if (section == "[[env.preview.d1_databases]]" && preview_id == "") {
          preview_id = val
        }
      }
    }
    END {
      if (prod_id == "" || preview_id == "" || prod_id == preview_id) {
        exit 1
      }
      exit 0
    }
  ' "$config_file"; then
    fail "Refusing to target preview: preview database_id matches production or is missing in wrangler.toml."
  fi
}

RESET_SQL="DELETE FROM presupuestos; DELETE FROM gastos; DELETE FROM ingresos; DELETE FROM ahorros; DELETE FROM periodos; DELETE FROM sqlite_sequence WHERE name IN ('periodos','gastos','ingresos','ahorros','presupuestos');"

if [[ "$TARGET_ENV" == "local" ]]; then
  DB_NAME="misfinanzas-db-local"
  LOCATION_FLAG="--local"
else
  verify_preview_db_separation
  DB_NAME="misfinanzas-db-preview"
  LOCATION_FLAG="--remote"
fi

CMD=(npx --no-install wrangler d1 execute "$DB_NAME" --config wrangler.toml --env "$TARGET_ENV" "$LOCATION_FLAG")

case "$MODE" in
  seed)
    CMD+=(--file=src/db/seed.sql)
    ;;
  minimal)
    CMD+=(--file=seed.sql)
    ;;
  reset)
    CMD+=(--command "$RESET_SQL")
    ;;
esac

if [[ $DRY_RUN -eq 1 ]]; then
  if [[ "$MODE" == "reset" ]]; then
    echo "npx --no-install wrangler d1 execute $DB_NAME --config wrangler.toml --env $TARGET_ENV $LOCATION_FLAG --command \"$RESET_SQL\""
  else
    printf '%s\n' "${CMD[*]}"
  fi
  exit 0
fi

exec "${CMD[@]}"
