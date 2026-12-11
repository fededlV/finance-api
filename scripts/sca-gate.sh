#!/usr/bin/env bash
set -euo pipefail

BASELINE_FILE="${SCA_BASELINE_FILE:-.github/sca-baseline.json}"
RESULT_FILE="${SCA_RESULT_FILE:-}"
TODAY="${SCA_TODAY:-$(date -u +%Y-%m-%d)}"

if [ ! -s "${BASELINE_FILE}" ]; then
  echo "::error::Missing or empty SCA baseline file: ${BASELINE_FILE}" >&2
  exit 1
fi

TMP_DIR=$(mktemp -d)
trap 'rm -rf "${TMP_DIR}"' EXIT

if [ -n "${SCA_AUDIT_FILE:-}" ]; then
  AUDIT_FILE="${SCA_AUDIT_FILE}"
else
  AUDIT_FILE="${TMP_DIR}/audit.json"
  npm audit --omit=dev --json > "${AUDIT_FILE}" || true
fi

if [ ! -s "${AUDIT_FILE}" ]; then
  echo "::error::npm audit produced empty output (${AUDIT_FILE})." >&2
  exit 1
fi

jq -e '.vulnerabilities | type == "object"' "${AUDIT_FILE}" >/dev/null

jq -r --slurpfile base "${BASELINE_FILE}" --arg today "${TODAY}" '
  ($base[0].advisories) as $allowed |
  ([$allowed[] | select(.expires < $today) | {id, package, expires}]) as $expired |
  ([.vulnerabilities | to_entries[] | .value.via[]
    | select(type == "object" and (.severity == "high" or .severity == "critical"))
    | {id: (.url | split("/") | last), package: .name, severity: .severity}]
    | unique_by(.id)) as $found |
  ([$allowed[].id]) as $allowed_ids |
  ([$found[] | select(.id as $id | ($allowed_ids | index($id)) | not)]) as $unlisted |
  {
    total_high_critical: ($found | length),
    baseline_count: ($allowed | length),
    unlisted: $unlisted,
    expired: $expired
  }
' "${AUDIT_FILE}" > "${TMP_DIR}/result.json"

if [ -n "${RESULT_FILE}" ]; then
  mv "${TMP_DIR}/result.json" "${RESULT_FILE}"
  OUT_FILE="${RESULT_FILE}"
else
  OUT_FILE="${TMP_DIR}/result.json"
fi
cat "${OUT_FILE}"

UNLISTED=$(jq -er '.unlisted | length' "${OUT_FILE}")
EXPIRED=$(jq -er '.expired | length' "${OUT_FILE}")

if ! [[ "${UNLISTED}" =~ ^[0-9]+$ && "${EXPIRED}" =~ ^[0-9]+$ ]]; then
  echo "::error::Invalid SCA counts (unlisted=${UNLISTED}, expired=${EXPIRED})." >&2
  exit 1
fi

if [ "${UNLISTED}" -gt 0 ] || [ "${EXPIRED}" -gt 0 ]; then
  echo "::error::SCA gate failed: ${UNLISTED} unlisted and ${EXPIRED} expired high/critical advisories." >&2
  exit 1
fi
