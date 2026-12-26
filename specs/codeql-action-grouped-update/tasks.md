# Tasks: `codeql-action-grouped-update` (`finance-api`)

- **Spec:** [spec.md](./spec.md)
- **Risk Tier:** Tier 3

### T0 — Cross-Vendor Spec-Challenge
- **Scope:** Gemini `architect/spec-challenge`; fold findings into the spec. **Gate:** human sets `Status: Approved`. T1 does not start before that.

### T1 — Update and Group
- **Scope:** spec §1.1–§1.3.
- **Verification:** S1, S2, S3, S5.
- **Size:** ~20 authored lines.

### T2 — Cross-Vendor Adversarial Diff Review and PR
- **Scope:** the parent supplies the raw outputs and the diff to Gemini `reviewer/adversarial-diff-review`, then opens the PR and checks S4. Sessions and prompt versions go in `handoff.md`.
