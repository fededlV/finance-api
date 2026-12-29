# Error & Resolution Log

Track non-trivial build, CI/CD pipeline, infrastructure, runtime, or environment errors encountered during development and how they were resolved.

> **Security Hygiene:** Never paste literal API keys, tokens, passwords, private keys, or raw PII into this log. Redact values before recording.

---

## Summary Index

| ID | Date | Area | Symptom | Root Cause | Resolution | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ERR-001` | `2026-12-26` | `ci` | `SAST (CodeQL)` fails on Dependabot PRs #12 and #13 | `init` and `analyze` pinned to different CodeQL versions | Pin both to `v4.39.7` and group their updates | `Resolved` |

---

## Entries

### `ERR-001` — CodeQL `init` and `analyze` Version Mismatch

- **Date:** `2026-12-26`
- **Area:** `ci-pipeline`
- **Context / Symptom:** `SAST (CodeQL)` failed on Dependabot PRs #12 and #13 with `Loaded a configuration file for version '4.39.6', but running version '4.39.7'`.
- **Root Cause:** `github/codeql-action/init` and `github/codeql-action/analyze` must run the same version. Dependabot treats them as separate dependencies and opened one PR for each, so neither PR could pass alone.
- **Resolution:** Pinned both actions in `.github/workflows/security.yml` to the `v4.39.7` commit in one change.
- **Prevention / Follow-up:** Added a `codeql-action` group to `.github/dependabot.yml`, so version updates for `github/codeql-action/*` arrive in one PR. The next CodeQL update is the first real test of the grouping.
- **Verification:** `grep -rn 'github/codeql-action' .github/workflows/` shows the same commit on both lines.
