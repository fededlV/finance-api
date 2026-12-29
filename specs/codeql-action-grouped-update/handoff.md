# Handoff: `codeql-action-grouped-update` (`finance-api`)

- **Current Phase:** T3 — publish. T1 and T2 are done; the push and the PR wait for human approval. The human approved the revised spec on `2026-12-29`; the `2026-12-26` approval covered the version before the challenge.
- **Author Agent:** claude
- **Spec-Challenge verdict:** `NOT_READY` (4 Blocking, 2 Important). Accepted findings were folded into the spec and tasks on `2026-12-26`; T1 waited for human re-approval, given on `2026-12-29`.
- **Second round:** `READY` (0 Blocking, 0 Important, 3 Minor), in the same Gemini session as the first round. The Minor findings were folded in afterwards; Gemini has not reviewed those edits.
- **Parent triage (first round):**
  - Accepted: exact `groups` YAML and a parser check in S3; criteria for the error-log entry and for closing #12/#13; explicit approval before push and PR; exact commands for S1, S2, S4, with the skipped `CodeQL` check allowed; separate rollback for each file.
  - Not needed now: a `security-updates` group. Dependabot security updates and vulnerability alerts are disabled in this repository.
  - Not blocking: `ai-workflow spec lint` fails here, but it also fails on the three earlier specs checked, and no repository rule requires it.
- **Parent-verified evidence (`2026-12-26`):**
  - `gh api repos/github/codeql-action/commits/v4.39.7 --jq .sha` → `536ab0cf61cdc964bbc218ac93b5274e7c297b2c`
  - `gh pr diff 12` changes only the `analyze` pin and `gh pr diff 13` only the `init` pin; both use that commit.
  - `gh pr checks` on #12 and #13: `SAST (CodeQL)` fails; `CodeQL` is skipped; every other check passes.
- **Revised criteria, tried by the parent (`2026-12-26`):**
  - S1, S2, S3 on a scratch clone with the planned change applied: `1`, `1`, `2`; `2 2 .github/workflows/security.yml`; exit `0`. With `pattern:` instead of `patterns:`, S3 fails with `AssertionError`.
  - S4: `false` on #12 and #13 (`SAST (CodeQL)` is `FAILURE`, `CodeQL` is `NEUTRAL`), `true` on #14. The installed `gh` has no `--json` flag for `gh pr checks`, so S4 uses `gh pr view`.
  - S6 on the current template: `2` and `9`, so it detects the unfilled placeholders.
  - S5 and S7 have not been run.
- **T1 verification, run by the parent (`2026-12-29`):**
  - S1: `1`, `1`, `2`. S2: `2 2 .github/workflows/security.yml`. S3: exit `0`. S6: `2`, `0`.
  - S5: `make fmt`, `make lint`, `make test`, `make scan`, and `WRANGLER_SEND_METRICS=false make build` exit `0`.
  - S4 needs the replacement PR and S7 needs its merge, so neither has been run.
- **T2 diff review (`2026-12-29`):** Gemini returned `PASS` with no findings. S4 and S7 are pending. `ai-workflow review audit` rejected this spec's tier line, so the review ran through `ai-delegate`.

## Delegation Sessions

| Task | Agent | Model | Session | Worktree | Date |
| :--- | :--- | :--- | :--- | :--- | :--- |
| T0 | gemini | gemini-4-carbon-high | fecade10-a4a0-4a6b-8c4b-b3ef1d5e17bc | - | 2026-12-26 |
| T0 | gemini | gemini-4-carbon-high | fecade10-a4a0-4a6b-8c4b-b3ef1d5e17bc | - | 2026-12-26 |
| T2 | gemini | gemini-4-carbon-high | cfd2eead-6284-4c94-9a33-520d82f7d76c | - | 2026-12-29 |

## Prompt Versions

| Task | Prompt | Pinned | Model | Tier | Findings |
| :--- | :--- | :--- | :--- | :--- | :--- |
| T0 | architect/spec-challenge@v4 | - | gemini-4-carbon-high | - | - |
| T0 | architect/spec-challenge@v4 | - | gemini-4-carbon-high | - | - |
| T2 | reviewer/adversarial-diff-review@v6 | - | gemini-4-carbon-high | - | - |
