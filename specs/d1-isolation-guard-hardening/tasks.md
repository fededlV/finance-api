# Tasks: `d1-isolation-guard-hardening` (`finance-api`)

- **Spec:** [spec.md](./spec.md)
- **Risk Tier:** Tier 3

### T0 — Cross-Vendor Spec-Challenge
- **Scope:** Gemini `architect/spec-challenge`; fold findings into the spec. **Gate:** human sets `Status: Approved`. T1 and T2 do not start before that.
- **Record:** every task updates this change's `handoff.md`: T0/T3 sessions and prompt versions, T1 Red/Green and mutation evidence plus the Bash 3.2 status (run or not run), T2 S4/S5 evidence.

### T1 — Guard and Self-Tests (Red first)
- **Scope:** spec §1.1–§1.4. Write the new cases and message assertions first, and record the failures.
- **Verification:** S1, S2, S3.
- **Size:** ~160 authored lines.

### T2 — Documentation
- **Scope:** spec §1.5.
- **Verification:** S4, S5.
- **Size:** ~20 authored lines.

### T3 — Cross-Vendor Adversarial Diff Review
- **Scope:** Parent supplies the raw S1–S5 outputs and the diff to Gemini `reviewer/adversarial-diff-review`. Fix Critical/High findings and re-verify.
