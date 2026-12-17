# Handoff: `env-local-d1-isolation` (`finance-api`)

- **Current Phase:** Verified (`2026-12-16`) — Amendment 1 approved by human and built; T4 round 2 (Gemini) returned PASS with no blocking defects. Merged in PR #8 (`7e294d4`). Review follow-ups: `specs/d1-isolation-guard-hardening/`.
- **Risk Tier:** Tier 3 (Critical)
- **Author Vendor:** Claude Code
- **Reviewer:** Gemini (`architect/spec-challenge` + `reviewer/adversarial-diff-review`) — cross-vendor

## Context & Decisions
- **Origin:** Follow-up tracked in `specs/safe-seed-scripts/` (Spec-Challenge B1): `[env.local]` reuses the production D1 `database_id`, so `--env local --remote` hits production.
- **Ordering:** Land before the P1.1 production rollout runbook (`specs/api-auth-multiuser/spec.md` §3); P1.1 (finance-api PR #7) and P1.2 (finance-app PR #5) are both merged.
- **Decision — sentinel instead of a real remote DB:** A fixed, obviously fake UUID (`00000000-0000-4000-8000-000000000000`) makes `--env local --remote` fail closed and creates no cloud resource. Alternative rejected: creating a real remote `misfinanzas-db-local` (extra cloud state, and `--remote` would then silently succeed against a DB nobody maintains).
- **Pre-spec evidence (`2026-12-13`):** In a scratch copy with the sentinel, `wrangler d1 migrations apply misfinanzas-db-local --env local --local --persist-to <scratch>` (Wrangler `4.83.0`) applied `0000`–`0002` and `SELECT COUNT(*) FROM categorias` succeeded; the local SQLite file got a new hash-based name, confirming the orphaning risk in spec §3.

## Build Evidence (`2026-12-14`, Parent-executed)
- **T1 Red:** `./scripts/test-wrangler-db-isolation.sh` before the guard existed → 18 failures, exit `1`. After the guard: all cases pass. `make lint` with `main`'s `wrangler.toml` → `FAILED: env.local reuses the production database_id.`, exit non-zero, no id printed.
- **T2 / S1:** `git diff main -- wrangler.toml` → only the `env.local` `database_id` line replaced by the sentinel plus the sentinel comment. `make lint` → `wrangler.toml D1 isolation: OK`.
- **S2:** scratch `--persist-to` → migrations `0000`–`0002` applied (24 commands), `SELECT COUNT(*) AS n FROM categorias` → `n = 8`, `success: true`.
- **S4:** `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build` → exit `0`; Vitest 13 files / 40 tests; build lists `env.financeDB` and `env.AUTH_RATE_LIMITER (20 requests/60s)`, no warnings.
- **S5:** only UUID matches are the sentinel, **except** the T0 delegation session ID in this file's Delegation Sessions table (not a `database_id`). Resolved by Amendment 1 (S5a/S5b split).

## Amendment 1 Build Evidence (`2026-12-16`, Parent-executed)
- **Red:** the letter-case case returned exit `0` instead of `1`. The `a=b.toml` case hung, because `awk` read the path as a variable assignment and waited on stdin; the self-tests now run the guard with an empty stdin, so this fails instead of hanging. **Green:** all cases pass.
- **S1:** only the `env.local` `database_id` line and its comment change in `wrangler.toml`.
- **S2:** scratch `--persist-to` → `0000`–`0002` applied; `n = 8`.
- **S3:** self-tests pass; the guard exits `1` on `main`'s `wrangler.toml` without printing an ID; both scripts are `100755`.
- **S4:** `make fmt`, `lint`, `test`, `scan`, and `build` exit `0`; Vitest 13 files / 40 tests.
- **S5:** S5a matches only the sentinel; S5b prints `S5b: OK (2 ids checked)`; S5c has no matches.
- **S6 (`2026-12-16`, human-approved, after the review):** `wrangler d1 execute misfinanzas-db-local --env local --remote --command "SELECT 1"` failed with `The database 00000000-0000-4000-8000-000000000000 could not be found [code: 7404]`. The process exit code was not captured.

## Delegation Sessions

| Task | Agent | Model | Session ID | Worktree | Date |
| :--- | :--- | :--- | :--- | :--- | :--- |
| T0 (attempt 1, FAILED: no output, headless Bash auto-denied) | gemini | - | b79dca5a-1937-4b4f-b077-ee4a55cecd8f | - | 2026-12-13 |
| T0 (attempt 2) | Antigravity (human-run) | Gemini 4 Neon | - | - | 2026-12-13 |
| T4 | gemini | - | 558d6b02-c45d-46c8-abc1-98015bce5816 | - | 2026-12-16 |
| T0b | gemini | - | 25702446-5d37-4dc7-adc4-e920f51ad8ea | - | 2026-12-14 |

## T0 Spec-Challenge Findings Disposition (Verdict: NOT READY — 0 Blocking, 2 Important, 2 Minor)
- **I1 (T1/T2 ID drift + Red self-contradiction):** Fixed — `spec.md` S1/S3/S6/§3 now reference T2 (the `wrangler.toml` commit); `scripts/test-wrangler-db-isolation.sh` tests synthetic fixtures only, the real file is checked by `make lint`.
- **I2 (guard edge cases):** Fixed — §1.2 now specifies exit `2` for missing/repeated `--config` value and nonexistent/unreadable path, caller-relative `--config` resolution, comment handling, strict three-section scoping, and exit `1` for empty or duplicate `database_id`; S3 adds matching cases.
- **M1 (malformed Prompt Versions table):** Fixed — header aligned to 6 columns.
- **M2 (`cf-typegen`):** Fixed — §1 Out of Scope notes no type change (binding name `financeDB` unchanged).

## T0b Spec-Challenge (post-approval, spec + ADR-0002) — Verdict: NOT READY (1B / 3I / 4M), all resolved by Amendment 1
- **B1:** S5 is self-falsified by delegation session IDs in `handoff.md`; it also omits ADR-0002 and is case-sensitive. Proposed fix: split S5 into a sentinel-only UUID grep (`-i`) over docs + `spec.md`/`tasks.md` + ADR, plus a no-real-ID check (`grep -qiF` against the non-sentinel IDs from `wrangler.toml`, never printed) that also covers `handoff.md`. Ruling: keep session IDs.
- **I1:** Rollback "revert T2" breaks `make lint`/CI; a rollback must revert T1+T2+T3 together and supersede ADR-0002.
- **I2:** ADR-0002 not linked from `spec.md` metadata / §1.4 / S5 / `tasks.md` T3.
- **I3:** `SETUP.md` §2–§3 still says `wrangler d1 create misfinanzas-db-local` + paste the ID; `QUICKSTART.md` §2 still says `REPLACE_WITH_LOCAL_DB_ID`.
- **M1:** ADR states S6 (remote fail-closed) as fact; add alternatives (omit `database_id`, non-UUID placeholder); note the one-binding-per-section guard constraint.
- **M2:** Case-sensitive comparison (normalize with `tolower`); document the double-quote-only parsing (other forms fail closed).
- **M3:** `AGENTS.md` Never rule should say "real (non-sentinel)" `database_id`.
- **M4:** T1 size is ~260 lines (not ~150); record `git ls-files -s` 100755.

## T4 Adversarial Diff Review — Verdict: FAIL (S1/S3/S4 PASS; S2/S5 FAIL), all resolved by Amendment 1
- **B1:** S2 / S5 / `git ls-files -s` raw outputs missing from the evidence bundle (S2 was summarized in prose only).
- **B2:** Same as T0b I3 (`SETUP.md` contradicts the sentinel).
- **B3:** Same as T0b B1 (S5 literal grep).
- **Non-blocking:** pass the config to `awk` via stdin (`=`/leading `-` filenames); add tests for `--config ""`, an unreadable file, and single-quoted values; `.github/copilot-instructions.md` does not mention the guard.

## Prompt Versions

| Task | Prompt ID@Version | Builder Model | Verifier Model | RDD Receipt | Findings |
| :--- | :--- | :--- | :--- | :--- | :--- |
| T0 | architect/spec-challenge@v1 | Claude Opus 5.5 | Gemini 4 Neon | - | 0B / 2I / 2M (all fixed) |
| T0b | architect/spec-challenge@v2 | Claude Opus 5.5 | Gemini (agy) | - | 1B / 3I / 4M (all fixed) |
| T4 | reviewer/adversarial-diff-review@v2 | Claude Opus 5.5 | Gemini (agy) | - | 3B / 0I / 5 obs (all fixed) |
| T4 (round 2) | reviewer/adversarial-diff-review@v3 | Claude Opus 5.5 | Gemini (agy) | - | PASS: 0B / 3 obs |
