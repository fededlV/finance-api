# Tasks: `codeql-action-grouped-update` (`finance-api`)

- **Spec:** [spec.md](./spec.md)
- **Risk Tier:** Tier 3

### T0 — Cross-Vendor Spec-Challenge
- **Scope:** Gemini `architect/spec-challenge`; fold findings into the spec. **Gate:** human sets `Status: Approved` on the revised spec. T1 does not start before that.

### T1 — Update and Group
- **Scope:** spec §1.1–§1.3.
- **Verification:** S1, S2, S3, S5, S6. The error-log entry cites only checks that have run; it does not claim that the PR's CI passed.
- **Size:** ~25 authored lines.

### T2 — Cross-Vendor Adversarial Diff Review
- **Scope:** the parent supplies the raw outputs and the diff to Gemini `reviewer/adversarial-diff-review`. Sessions and prompt versions go in `handoff.md`.
- **Verification:** the review passes. If a fix changes the diff, T1's checks and this review run again before T3.

### T3 — Publish
- **Gate:** ask the human before `git push` and `gh pr create`. The human decides the merge.
- **Verification:** S4.

### T4 — After the Merge
- **Scope:** spec §1.4 and the Dependabot configuration check in spec §3. **Gate:** ask the human before closing a PR.
- **Verification:** S7.
