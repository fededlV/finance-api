# Spec: Harden the D1 Isolation Guard (`finance-api`)

- **Change:** `d1-isolation-guard-hardening` (follow-up to `specs/env-local-d1-isolation/`, before the P1.1 production rollout)
- **Status:** Approved (human, `2026-12-16`)
- **Risk Tier:** Tier 3 (Critical — the guard protects the "Worker bindings" surface in `AGENTS.md`; `wrangler.toml` itself is not modified)
- **Date:** `2026-12-16`
- **ADR:** [ADR-0002](../../docs/adr/0002-env-local-d1-sentinel.md) (decision unchanged)

## 1. Goal & Scope

The review of PR #8 approved the sentinel and the static guard, and left non-blocking findings. This change closes them and records the result of the remote fail-closed check (S6 of the parent spec).

### In Scope
1. **Reject `preview_database_id` (`scripts/check-wrangler-db-isolation.sh`):** Wrangler uses this key as the D1 database for `wrangler dev`, so setting it to the production ID would reopen remote access to production while the guard prints OK.
   - Exit `1` when the key appears in `[[env.local.d1_databases]]` or `[[env.preview.d1_databases]]`, whatever its value (including empty, single-quoted, or unquoted). Neither section uses it today.
   - The message names the section as `env.local` or `env.preview` and never prints the value.
   - Match the bare key and the quoted forms (`"preview_database_id"`, `'preview_database_id'`). Ignore full-line comments, trailing comments, and occurrences inside another key's value.
   - The key stays allowed in the production section and ignored in out-of-scope sections.
2. **Bash 3.2 compatibility (guard and self-tests):** replace associative arrays (`declare -A`) and case-conversion expansions (`${var^^}`) so both scripts run on stock macOS Bash. Do not expand possibly empty arrays, which abort under `set -u` on Bash 3.2.
3. **Accurate diagnostic:** when a `database_id` is empty or not double-quoted, say `empty or not double-quoted`, not only `empty`.
4. **Self-tests prove which rule fired (`scripts/test-wrangler-db-isolation.sh`):** every case that expects exit `1` or `2` also asserts its expected message, passed to `run_case` as a required argument and matched as a fixed substring (`grep -qF --`). Add fixtures where the production or preview ID equals the sentinel, the only inputs where the two `env.local` pairwise comparisons decide the result.
5. **Documentation:**
   - `specs/env-local-d1-isolation/handoff.md`: record the S6 result.
   - ADR-0002: replace "not yet confirmed" with the observed result, and add the `preview_database_id` rule.
   - `AGENTS.md` Domain Invariant 8: add the `preview_database_id` rule.

### Out of Scope
- Any change to `wrangler.toml`, `Makefile`, CI workflows, or runtime code.
- Replacing the `awk` extraction with a TOML parser. Unsupported ways to declare `database_id` (inline tables, quoted keys) already fail closed, because the section then has no `database_id`.
- Any further `--remote` command.

## 2. Acceptance Criteria (Falsifiable)

### S1 — `preview_database_id` is rejected
- *Given* an otherwise valid fixture,
- *When* the guard runs with the key under each of `env.local` and `env.preview`, in each of the bare, double-quoted, and single-quoted key forms,
- *Then* all six cases exit `1`, the message contains the section name, and no fixture ID is printed.
- *And* it also exits `1` when the value is `""`, single-quoted, or unquoted.
- *And* it exits `0` when the key appears only in a full-line comment, in a trailing comment, inside another key's value, in the production section, or in an out-of-scope section.

### S2 — Self-tests detect a removed or wrong rule
- **Harness:** for each mutation, copy `scripts/test-wrangler-db-isolation.sh` and a mutated guard into `<tmp>/scripts/`, so the self-tests resolve `REPO_ROOT` to `<tmp>` and run against the mutated copy. No override flag is added.
- *Given* one mutation per copy, each disabling exactly one check: missing, duplicate, empty or not double-quoted, `env.local` equals production, `env.preview` equals production, `env.local` equals `env.preview`, non-sentinel `env.local`, `preview_database_id`, and one `usage_fail` check,
- *When* the self-tests run against each copy,
- *Then* they exit non-zero for every mutation, and exit `0` for an unmutated control copy.
- *And* fixtures exist where production equals the sentinel and where the preview ID equals the sentinel, with `env.local` also set to the sentinel. Disabling the matching `env.local` comparison changes their exit code from `1` to `0`.
- *And* the empty and the single-quoted `database_id` cases assert the text `empty or not double-quoted`.
- *And* every case that expects exit `1` or `2` passes a non-empty expected message to `run_case`, which itself fails if that argument is empty for a non-zero case.
- The mutation run is verification evidence only; it is not committed.

### S3 — Bash 3.2 compatibility
- *When* running `grep -nE '(declare|local|typeset)[[:space:]]+-[A-Za-z]*[Alung]|mapfile|readarray|\$\{[A-Za-z_][A-Za-z0-9_]*(\^|,|@)|\|&|&>>|;;&|;&|\[\[[[:space:]]+-v[[:space:]]' scripts/check-wrangler-db-isolation.sh scripts/test-wrangler-db-isolation.sh`,
- *Then* there are no matches.
- Execution on a real Bash 3.2 is recorded in `handoff.md` if one is available; otherwise it is recorded as not run.

### S4 — No regression
- *When* running `make fmt`, `make lint`, `make test`, `make scan`, and `WRANGLER_SEND_METRICS=false make build`,
- *Then* all exit `0`, `make lint` prints `wrangler.toml D1 isolation: OK`, and Vitest reports 13 files / 40 tests.
- *And* every path in `git diff --name-only main` is one of: the two scripts, `AGENTS.md`, `docs/adr/0002-env-local-d1-sentinel.md`, `specs/env-local-d1-isolation/handoff.md`, or a file under `specs/d1-isolation-guard-hardening/`.
- *And* every self-test case that exists on `main` is kept with the same expected exit code.

### S5 — Documentation matches the evidence
- `handoff.md` of the parent spec records the S6 command, date, and error `7404`, and states that the process exit code was not captured.
- *When* running `grep -n 'not yet confirmed' docs/adr/0002-env-local-d1-sentinel.md`, *then* there are no matches. The ADR records error `7404` and does not claim a verified exit code.
- `grep -c preview_database_id` returns at least `1` for both `AGENTS.md` and ADR-0002, and both state that the key is rejected in `env.local` and `env.preview`.
- The S5a check of the parent spec passes with `spec.md` and `tasks.md` of this change added to its file list, and S5b passes unchanged.

## 3. Risks & Rollback

- **False positive:** a future legitimate `preview_database_id` in `env.preview` fails `make lint`. This is intended: adding one requires a spec, because it selects a remote database.
- **Rollback:** revert the PR. The previous guard and the sentinel keep working; there is no remote or data state.
