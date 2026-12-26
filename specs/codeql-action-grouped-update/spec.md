# Spec: Update CodeQL Actions Together (`finance-api`)

- **Change:** `codeql-action-grouped-update` (replaces Dependabot PRs #12 and #13)
- **Status:** Proposed
- **Risk Tier:** Tier 3 (Critical: `.github/workflows/**` is a high-risk surface in `AGENTS.md`)
- **Date:** `2026-12-26`

## 1. Goal & Scope

`github/codeql-action/init` and `github/codeql-action/analyze` must run the same version. Dependabot opened one PR for each, so both fail the `SAST (CodeQL)` check with `Loaded a configuration file for version '4.39.6', but running version '4.39.7'`. Neither PR can pass alone.

### In Scope
1. **`.github/workflows/security.yml`:** pin `init` and `analyze` to `536ab0cf61cdc964bbc218ac93b5274e7c297b2c` (`# v4.39.7`). The GitHub API resolves the upstream tag `v4.39.7` to this commit, and both Dependabot PRs use it.
2. **`.github/dependabot.yml`:** add a `codeql-action` group with the pattern `github/codeql-action/*`, so later updates arrive in one PR.
3. **`docs/error-log.md`:** add an entry with the cause, fix, and prevention.
4. Close PRs #12 and #13 as superseded after the replacement merges, if Dependabot has not closed them.

### Out of Scope
- Other actions, workflow permissions, triggers, CodeQL queries, or application code.

## 2. Acceptance Criteria (Falsifiable)

- **S1 — Same pin:** `grep -c 'github/codeql-action/.*@536ab0cf61cdc964bbc218ac93b5274e7c297b2c # v4.39.7' .github/workflows/security.yml` prints `2`, and no other `github/codeql-action` reference exists in `.github/workflows/`.
- **S2 — Minimal workflow diff:** `security.yml` changes exactly two lines.
- **S3 — Grouping:** `dependabot.yml` is valid YAML, and its `github-actions` entry has the group with that pattern. The schedule, cooldown, and commit prefix are unchanged.
- **S4 — CI:** every check on the replacement PR passes, including `SAST (CodeQL)`.
- **S5 — No regression:** `make fmt`, `make lint`, `make test`, `make scan`, and `WRANGLER_SEND_METRICS=false make build` exit `0`.

Dependabot applies the grouping only after the merge, so the next CodeQL update is its first real test.

## 3. Risks & Rollback

- **Third-party code in CI:** the new version runs with `security-events: write`. Pinning the full commit SHA keeps a moved tag from changing what runs.
- **Rollback:** revert the PR. Production is not affected.
