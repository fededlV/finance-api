# Spec: Isolate `[env.local]` D1 Binding from Production (`finance-api`)

- **Change:** `env-local-d1-isolation` (P0.6 follow-up, prerequisite for the P1.1 production rollout)
- **Status:** Approved (human, `2026-12-14`; Amendment 1 re-approved by human, `2026-12-16`)
- **Risk Tier:** Tier 3 (Critical — modifies `wrangler.toml`, which matches `**/wrangler.toml` and the project-specific "Worker bindings: a wrong binding or database id hits production data" surface in `AGENTS.md`)
- **Date:** `2026-12-13` (Amendment 1: `2026-12-16`, see §5)
- **ADR:** [ADR-0002](../../docs/adr/0002-env-local-d1-sentinel.md)

## 1. Goal & Scope

`[[env.local.d1_databases]]` in `wrangler.toml` declares `database_name = "misfinanzas-db-local"` but reuses the **production** `database_id` of the top-level `misfinanzas-db` binding (discovered as Spec-Challenge B1 in `specs/safe-seed-scripts/spec.md`). Any `wrangler` command run with `--env local --remote` (for example `wrangler d1 execute misfinanzas-db-local --env local --remote ...`, `wrangler d1 migrations apply misfinanzas-db-local --env local --remote`, or `wrangler dev --env local --remote`) therefore reads and writes **production data**. `scripts/seed-d1.sh` guards its own invocations, but raw `wrangler` commands are unguarded.

This change makes `--env local --remote` **fail closed** and adds a static guard so the collision cannot be reintroduced. It must land before the P1.1 production rollout runbook (`specs/api-auth-multiuser/spec.md` §3), which involves hand-run `wrangler` commands against production.

### In Scope
1. **Sentinel `database_id` for `[env.local]` (`wrangler.toml`):**
   - Replace the `[[env.local.d1_databases]]` `database_id` with the fixed, documented sentinel `00000000-0000-4000-8000-000000000000` (syntactically valid UUIDv4 with an all-zero payload; Cloudflare-issued IDs are random, so it cannot name a real remote database).
   - Add a TOML comment above it: `# Local-only sentinel: no remote database has this id, so --env local --remote fails closed. Never replace it with a real id.`
   - Leave the top-level (production) binding, `[env.preview]` binding, `binding = "financeDB"`, `database_name` values, and all `ratelimits` blocks byte-for-byte unchanged.
   - Do **not** create any remote D1 database.
2. **Static isolation guard (`scripts/check-wrangler-db-isolation.sh`, mode `100755`):**
   - `bash`, `set -euo pipefail`. Accepts one optional argument `--config <path>`:
     - A relative `<path>` is resolved against the **caller's** working directory before any `cd`; with no `--config`, the default is `<repo-root>/wrangler.toml` (repo root resolved like `scripts/seed-d1.sh`), so the script works from any subdirectory.
     - Exit `2` (generic message, never dumping file content) on: any unknown argument, repeated `--config`, `--config` without a value, or a config path that does not exist or is not readable.
   - Extracts `database_id` values with `awk` (no new dependencies), feeding the config through stdin so paths containing `=` or starting with `-` are not misread as `awk` arguments, with these parsing rules:
     - Ignores full-line comments (`^[[:space:]]*#`) and strips trailing `# ...` comments after `database_id = "..."`.
     - Scopes extraction to exactly three array-table sections: `[[d1_databases]]` (production), `[[env.preview.d1_databases]]`, and `[[env.local.d1_databases]]`; a `database_id` in any other section is ignored, and a new `[` header ends the current section.
     - Accepts only double-quoted values. Any other form (single-quoted, unquoted) counts as empty, so the guard fails closed.
     - Compares values case-insensitively (normalized to lowercase).
     - Supports exactly one D1 binding per section; adding a second one requires updating the guard.
   - Exits `1` with a generic message (never printing any `database_id` value) when:
     - any of the three sections has no `database_id`, or has `database_id = ""`;
     - any section declares `database_id` more than once;
     - any two `database_id` values are equal;
     - the `env.local` `database_id` is not exactly the sentinel.
   - Exits `0` and prints `wrangler.toml D1 isolation: OK` otherwise.
   - Wired into `Makefile` `lint` target (runs in CI via the existing `make lint` step; no `.github/workflows/**` change).
3. **Guard self-tests (`scripts/test-wrangler-db-isolation.sh`, mode `100755`):**
   - Builds fake `wrangler.toml` fixtures in a `mktemp -d` directory using only fake IDs, runs the guard with `--config`, and asserts exit codes and that output never contains any fixture ID.
   - Tests **only synthetic fixtures**, never the real `wrangler.toml` (the real file is checked by `make lint`), so the self-tests pass both before (Red) and after (Green) the `wrangler.toml` change.
   - Wired into `Makefile` `test` target after `./scripts/test-seed-d1.sh`.
4. **Documentation (`SETUP.md`, `README.md`, `QUICKSTART.md`, `AGENTS.md`, `.github/copilot-instructions.md`, ADR-0002):**
   - `SETUP.md` / `README.md`: note that `env.local` is local-only (sentinel ID), that `--remote` with `--env local` now errors by design, and the one-time local rebuild after upgrading: `npx wrangler d1 migrations apply misfinanzas-db-local --env local --local` then `./scripts/seed-d1.sh --env local`.
   - `AGENTS.md`: add the sentinel rule under Domain Invariants (`env.local` D1 `database_id` must stay the sentinel; `scripts/check-wrangler-db-isolation.sh` enforces it) and add the guard to the entry points list.
   - `SETUP.md` §2–§3: remove the `wrangler d1 create misfinanzas-db-local` step and state that only the production and preview IDs are filled in; the `env.local` sentinel is never replaced.
   - `QUICKSTART.md` §2: remove `REPLACE_WITH_LOCAL_DB_ID` and add the same note.
   - `.github/copilot-instructions.md`: mention the isolation guard in `make lint` and its self-tests in `make test`.
   - ADR-0002: describe the remote fail-closed behavior as expected until S6 is executed; add the rejected alternatives (omitting `database_id`, non-UUID placeholder); note the one-binding-per-section constraint; align its rollback with §3.
   - Never write any real `database_id` value in docs. Reword the `AGENTS.md` Never rule to "real (non-sentinel) D1 `database_id` values", since the sentinel is documented on purpose.

### Out of Scope
- Changing the production or preview bindings, IDs, names, or Worker names.
- Migrating existing local developer data into the new local database file (see §3).
- Changing `scripts/seed-d1.sh` behavior (its preview pre-check stays as is).
- Vitest configuration: `vitest.config.ts` uses `environment: 'local'`, but `@cloudflare/vitest-plugin` gives each test run isolated miniflare storage, so the ID change does not affect tests (asserted by S4).
- The P1.1 production rollout itself (human-executed, separate Ask First).
- `npm run cf-typegen` / `src/types/env.d.ts`: the binding name (`financeDB`) and its type do not change, so the `AGENTS.md` "regenerate binding types after changing `wrangler.toml`" step produces no type change (no generated type file is tracked).

## 2. Acceptance Criteria (Falsifiable)

### S1 — Sentinel applied, other bindings untouched
- *Given* the branch after T2,
- *When* running `git diff main -- wrangler.toml`,
- *Then* exactly one `database_id` line changes (the one inside `[[env.local.d1_databases]]`), its new value is `00000000-0000-4000-8000-000000000000`, the only other added lines are the sentinel comment, and no line is removed besides the old `env.local` `database_id` line.

### S2 — Local workflow still works on the sentinel
- *Given* a fresh `--persist-to "$(mktemp -d)"` directory,
- *When* running `npx --no-install wrangler d1 migrations apply misfinanzas-db-local --env local --local --persist-to <dir>` and then `npx --no-install wrangler d1 execute misfinanzas-db-local --env local --local --persist-to <dir> --command "SELECT COUNT(*) AS n FROM categorias"`,
- *Then* both exit `0`, migrations `0000`–`0002` are reported applied, and the query returns `n = 8`.
- (Pre-spec evidence: the same apply was run on a scratch copy with the sentinel on `2026-12-13` → all three migrations applied, `success: true`.)

### S3 — Static guard catches every collision shape
- *Given* `scripts/test-wrangler-db-isolation.sh` with fake fixtures,
- *When* it runs the guard against each fixture,
- *Then*:
  - a valid fixture (three distinct IDs, `env.local` = sentinel) → exit `0`, stdout `wrangler.toml D1 isolation: OK`;
  - a valid fixture plus a commented-out `# database_id = "<prod fixture id>"` line under `[[env.local.d1_databases]]` and a trailing `# comment` on a `database_id` line → exit `0`;
  - a valid fixture plus a `database_id` equal to production under an unrelated section (e.g. `[[env.other.d1_databases]]`) → exit `0` (out-of-scope sections ignored);
  - guard invoked from a subdirectory with a relative `--config` path → resolves against the caller's directory (same result as from the fixture root);
  - `env.local` equals production → exit `1`;
  - `env.preview` equals production → exit `1`;
  - `env.local` equals `env.preview` → exit `1`;
  - `env.local` is a distinct but non-sentinel ID → exit `1`;
  - any section missing `database_id` → exit `1`;
  - any section with `database_id = ""` → exit `1`;
  - a section declaring `database_id` twice → exit `1`;
  - a `database_id` in single quotes → exit `1`;
  - two sections whose IDs differ only in letter case → exit `1`;
  - a valid fixture whose relative file name contains `=` → exit `0`;
  - unknown argument, repeated `--config`, `--config` without a value, or `--config ""` → exit `2`;
  - `--config` pointing to a nonexistent or unreadable file → exit `2` (the unreadable case is skipped with a message when running as root);
  - for every failing case, combined stdout+stderr contains **none** of the fixture IDs (`grep -F` returns no match);
  - the script exits non-zero if any assertion fails.
- *And* reverting T2 (restoring the production ID under `env.local`) makes `make lint` exit non-zero.

### S4 — Full gate stays green
- *When* running `make fmt`, `make lint`, `make test`, `make scan`, and `WRANGLER_SEND_METRICS=false make build`,
- *Then* all exit `0`; `make lint` output includes `wrangler.toml D1 isolation: OK`; Vitest test counts equal `main` (13 files / 40 tests at `ce3e2e6`); the build output still lists `env.financeDB` and `env.AUTH_RATE_LIMITER (20 requests/60s)` with 0 warnings.

### S5 — Docs synced without leaking IDs
- *Given* the delegation session IDs recorded in `handoff.md` are UUIDs but not `database_id` values, the sentinel check and the real-ID check are separate.
- **S5a (sentinel only)** — *When* running `grep -rniE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' README.md SETUP.md QUICKSTART.md AGENTS.md .github/copilot-instructions.md docs/adr/0002-env-local-d1-sentinel.md specs/env-local-d1-isolation/spec.md specs/env-local-d1-isolation/tasks.md`, *then* the only UUID matched is the sentinel `00000000-0000-4000-8000-000000000000`.
- **S5b (no real ID, `handoff.md` included)** — *When* running the S5b command in §4, which compares every non-sentinel `database_id` in `wrangler.toml` (case-insensitive, never printed) against all Markdown docs and specs, *then* it prints `S5b: OK (2 ids checked)` and exits `0`.
- **S5c (no contradictory setup steps)** — *When* running `grep -nE 'd1 create misfinanzas-db-local|REPLACE_WITH_LOCAL_DB_ID' README.md SETUP.md QUICKSTART.md`, *then* there are no matches.
- *And* `SETUP.md` and `README.md` contain the local rebuild commands from §1.4.

### S6 — Remote fail-closed (human-executed, optional, Ask First)
- *Given* T2 is applied and the operator approves one read-only remote call,
- *When* running `npx wrangler d1 execute misfinanzas-db-local --env local --remote --command "SELECT 1"`,
- *Then* it exits non-zero with a "database not found"-class error and no production query runs.
- Not part of automated verification (it contacts the Cloudflare API); record the result in `handoff.md` if executed.

## 3. Risks, Mitigations & Rollback

- **Orphaned local data (confirmed):** Miniflare names the local SQLite file after a hash of the `database_id`. With the sentinel, `--env local --local` opens a new, empty file; the old file under `.wrangler/state/v3/d1/miniflare-D1DatabaseObject/` stays on disk untouched (no deletion step). Developers rebuild with the two commands in §1.4. Local data is test data by policy (`seed-d1.sh`), so nothing of value is lost.
- **Top-level `--local` without `--env`:** Commands that omit `--env` keep resolving to the production binding (`--local` → old local file; `--remote` → production). Unchanged by this spec and already governed by `AGENTS.md` ("Pass `--env local` or `--env preview` explicitly" + Ask First for `--remote` against `misfinanzas-db`).
- **Someone "fixes" the sentinel back to a real ID:** Caught by S3 (`make lint` in CI fails).
- **Rollback:** Revert T1, T2, and T3 together (the whole PR) and mark ADR-0002 as superseded. Reverting only T2 leaves the guard active and breaks `make lint` and CI. A rollback reintroduces the production collision, so do it only together with a stop on `--env local --remote` usage. No remote state changes, so no data rollback is needed.

## 4. Verification Commands

```bash
make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build
./scripts/test-wrangler-db-isolation.sh
git ls-files -s scripts/check-wrangler-db-isolation.sh scripts/test-wrangler-db-isolation.sh   # both 100755

# S5b: no real database_id in any Markdown doc or spec (ids are never printed)
(
  ids="$(sed -nE 's/^[[:space:]]*database_id[[:space:]]*=[[:space:]]*"([^"]+)".*/\1/p' wrangler.toml | grep -vxF '00000000-0000-4000-8000-000000000000' | sort -u)"
  count="$(grep -c . <<<"$ids")"
  [ "$count" -eq 2 ] || { echo "S5b: FAILED (expected 2 ids, got $count)"; exit 1; }
  if grep -rqiF -f <(printf '%s\n' "$ids") --include='*.md' --exclude-dir=node_modules . ; then
    echo "S5b: FAILED (real database_id found in docs)"; exit 1
  fi
  echo "S5b: OK ($count ids checked)"
)
```

## 5. Amendment 1 (`2026-12-16`)

Folds in the T0b Spec-Challenge and T4 adversarial review findings (see `handoff.md`). The sentinel decision and the `wrangler.toml` change are unchanged.

- **S5** split into S5a/S5b/S5c: the original grep was falsified by the session IDs in `handoff.md` and did not cover ADR-0002 or `QUICKSTART.md`.
- **§1.4** extended to the setup steps that told developers to paste a real local ID.
- **§3 Rollback** corrected: T1–T3 are reverted together.
- **§1.2 / S3** hardened: stdin input, case-insensitive comparison, double-quote-only parsing, and matching tests.
