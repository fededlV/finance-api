# Handoff: `d1-isolation-guard-hardening` (`finance-api`)

- **Current Phase:** Approved (human, `2026-12-16`) — T1 and T2 built; T3 (Gemini) returned PASS with no blocking defects. Pending: PR
- **Risk Tier:** Tier 3 (Critical)
- **Author Vendor:** Claude Code
- **Reviewer:** Gemini (cross-vendor)

## Context & Decisions
- **Origin:** non-blocking findings from the PR #8 review (merged as `7e294d4`).
- **S6 of the parent spec (`2026-12-16`, human-approved):** `wrangler d1 execute misfinanzas-db-local --env local --remote --command "SELECT 1"` failed with `The database 00000000-0000-4000-8000-000000000000 could not be found [code: 7404]`. The process exit code was not captured.

## T0 Spec-Challenge — Verdict: NOT READY (2B / 2I / 3M), all folded in
- **B1:** S2 now defines the mutation harness and requires exit-code detection for the sentinel-collision fixtures.
- **B2:** added criteria for the diagnostic text, the exit `2` messages, and the `AGENTS.md` / ADR-0002 rule.
- **I1:** broader Bash 4+ pattern in S3, plus the empty-array note. **I2:** S1 covers any value and non-key occurrences, and fixes the section labels.
- **M1–M3:** S5a file list, S4 path allowlist, and `handoff.md` updates in `tasks.md`.

## T0b Spec-Challenge (fresh session, revised spec) — Verdict: READY (0B / 0I / 3M), all folded in
- Confirmed every T0 finding as resolved.
- **M1:** fixed-string message matching in §1.4. **M2:** `[[ -v` added to the S3 pattern. **M3:** this table and note updated.

## Build Evidence (`2026-12-16`, Parent-executed)
- **T1 Red:** new self-tests against the guard from `main` → 29 failures, exit `1` (all 12 `preview_database_id` cases passed the guard; old messages did not match). **Green:** all cases pass.
- **S2:** 9 mutations, 9 detected; the unmutated control exits `0`. With the matching comparison disabled, the two sentinel-collision fixtures change from exit `1` to `0`.
- **S3:** the static pattern has no matches. Both scripts also pass on a real Bash 3.2.57 (`bash:3.2` container, no network, read-only mounts).
- **S4:** `make fmt`, `lint`, `test`, `scan`, and `build` exit `0`; Vitest 13 files / 40 tests.
- **S5:** ADR-0002, `AGENTS.md`, and the parent `handoff.md` updated; S5a and S5b pass.

## Delegation Sessions

| Task | Agent | Model | Session ID | Worktree | Date |
| :--- | :--- | :--- | :--- | :--- | :--- |
| T0 | gemini | - | 365901c0-6b4a-46ad-acf6-816ea5253dc9 | - | 2026-12-16 |
| T0b | gemini | - | 92c41ea2-e96a-43af-b6d3-0c704a145302 | - | 2026-12-16 |
| T3 | gemini | - | a0c35ff6-ecff-4c8a-9151-21da7d9120d8 | - | 2026-12-16 |

## Prompt Versions

| Task | Prompt ID@Version | Builder Model | Verifier Model | RDD Receipt | Findings |
| :--- | :--- | :--- | :--- | :--- | :--- |
| T0 | architect/spec-challenge@v3 | Claude Opus 5.5 | Gemini (agy) | - | 2B / 2I / 3M (all fixed) |
| T0b | architect/spec-challenge@v3 | Claude Opus 5.5 | Gemini (agy) | - | READY: 0B / 0I / 3M (all fixed) |
| T3 | reviewer/adversarial-diff-review@v3 | Claude Opus 5.5 | Gemini (agy) | - | PASS: 0B / 2 obs |
