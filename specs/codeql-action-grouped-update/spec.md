# Spec: Update CodeQL Actions Together (`finance-api`)

- **Change:** `codeql-action-grouped-update` (replaces Dependabot PRs #12 and #13)
- **Status:** Approved (human, `2026-12-29`; revised after the Gemini Spec-Challenge)
- **Risk Tier:** Tier 3 (Critical: `.github/workflows/**` is a high-risk surface in `AGENTS.md`)
- **Date:** `2026-12-26`

## 1. Goal & Scope

`github/codeql-action/init` and `github/codeql-action/analyze` must run the same version. Dependabot opened one PR for each, so both fail the `SAST (CodeQL)` check with `Loaded a configuration file for version '4.39.6', but running version '4.39.7'`. Neither PR can pass alone.

### In Scope
1. **`.github/workflows/security.yml`:** pin `init` and `analyze` to `536ab0cf61cdc964bbc218ac93b5274e7c297b2c` (`# v4.39.7`). The GitHub API resolves the upstream tag `v4.39.7` to this commit, and both Dependabot PRs use it.
2. **`.github/dependabot.yml`:** add this block to the existing `github-actions` entry, so later version updates arrive in one PR:

   ```yaml
       groups:
         codeql-action:
           applies-to: version-updates
           patterns:
             - "github/codeql-action/*"
   ```
3. **`docs/error-log.md`:** replace the `ERR-001` template placeholders, in both the index and the entry, with this failure: cause, fix, prevention, and verification.
4. **PRs #12 and #13:** after the replacement merges, close them as superseded if Dependabot has not. Do not use `@dependabot ignore` commands, because they would suppress later updates.

### Out of Scope
- Other actions, workflow permissions, triggers, CodeQL queries, or application code.
- A `security-updates` group. Dependabot security updates are disabled in this repository. If they are enabled later, they need their own group, because this one covers version updates only.

## 2. Acceptance Criteria (Falsifiable)

Run the commands from the repository root.

- **S1 — Same pin:** each of the first two commands prints `1`, and the third prints `2`.

  ```bash
  grep -cE '^ {8}uses: github/codeql-action/init@536ab0cf61cdc964bbc218ac93b5274e7c297b2c # v4\.39\.7$' .github/workflows/security.yml
  grep -cE '^ {8}uses: github/codeql-action/analyze@536ab0cf61cdc964bbc218ac93b5274e7c297b2c # v4\.39\.7$' .github/workflows/security.yml
  grep -rn 'github/codeql-action' .github/workflows/ | wc -l
  ```
- **S2 — Minimal workflow diff:** this prints one line with `2` added, `2` deleted, and `.github/workflows/security.yml`.

  ```bash
  git diff --numstat "$(git merge-base origin/main HEAD)" -- .github/workflows/
  ```
- **S3 — Grouping:** this exits `0`. It compares the whole file, so a misspelled key or a changed schedule, cooldown, or commit prefix fails.

  ```bash
  python3 - <<'PY'
  import yaml
  assert yaml.safe_load(open(".github/dependabot.yml")) == {
      "version": 2,
      "updates": [{
          "package-ecosystem": "github-actions",
          "directory": "/",
          "schedule": {"interval": "weekly"},
          "cooldown": {"default-days": 7},
          "commit-message": {"prefix": "chore(ci)"},
          "groups": {"codeql-action": {
              "applies-to": "version-updates",
              "patterns": ["github/codeql-action/*"],
          }},
      }],
  }
  PY
  ```
- **S4 — CI:** once the replacement PR's checks finish, this prints `true`. The separate `CodeQL` check was skipped on #12 and #13, so a skipped or neutral result is allowed for any check except `SAST (CodeQL)`.

  ```bash
  gh pr view <pr> --json statusCheckRollup --jq '.statusCheckRollup | any(.[]; .name == "SAST (CodeQL)" and .conclusion == "SUCCESS") and all(.[]; .conclusion == "SUCCESS" or (.name != "SAST (CodeQL)" and (.conclusion == "SKIPPED" or .conclusion == "NEUTRAL")))'
  ```
- **S5 — No regression:** `make fmt`, `make lint`, `make test`, `make scan`, and `WRANGLER_SEND_METRICS=false make build` exit `0`. `make scan` needs network access for `npm audit`.
- **S6 — Error log:** the first command prints `2` and the second prints `0` (`grep` then exits `1`, which is expected). The entry contains no secrets or account identifiers.

  ```bash
  grep -c 'ERR-001' docs/error-log.md
  grep -cE 'YYYY-MM-DD|`<|ci\\\|infra' docs/error-log.md
  ```
- **S7 — Old PRs closed (after the merge):** for `12` and for `13`, this prints `CLOSED false`, where `false` means that no comment uses `@dependabot ignore`.

  ```bash
  gh pr view <pr> --json state,comments --jq '"\(.state) \(any(.comments[]; .body | contains("@dependabot ignore")))"'
  ```

## 3. Risks, Failure Modes & Rollback

- **Third-party code in CI:** the new version runs with `security-events: write`. Pinning the full commit SHA keeps a moved tag from changing what runs.
- **`SAST (CodeQL)` fails on `v4.39.7`:** do not merge. Do not weaken queries or permissions in this change; report the failure to the human.
- **GitHub rejects the Dependabot configuration:** S3 cannot detect this, because GitHub validates the file on its side. After the merge, check the Dependabot page under the repository's Insights → Dependency graph for a configuration error. The next CodeQL update is the first real test of the grouping.
- **Rollback:** roll back only the part that failed. Production is not affected.
  - CodeQL regression: revert both pins together to `819595899d1cfe1cc8699600736abce75d59edb3` (`# v4.39.6`) and keep the group.
  - Dependabot configuration error: fix or remove the `groups` block and keep the pins.
