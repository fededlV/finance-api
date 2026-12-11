# Tasks: `ci-devsecops-pipelines` (`finance-api`)

> Vertical, reviewable slices (`<= 400` authored changed lines per commit). **Tier 3 Stop Gate:** Do NOT implement Task 1+ until cross-vendor Spec-Challenge (`architect/spec-challenge`) passes and `spec.md` has explicit human `Status: Approved`.

## Task 0 — Tier 3 Spec-Challenge & Human Approval Gate
- **Risk Tier:** Tier 3 (Governance)
- **Steps:**
  1. Run cross-vendor read-only `architect/spec-challenge` (`ai-delegate claude --prompt-id architect/spec-challenge --spec ci-devsecops-pipelines --task T0 --tier 3`; read-only mode is enforced automatically by `ai-delegate` for `architect/*`).
  2. Address all Blocking/Important findings in `spec.md`, `tasks.md`, and `handoff.md`.
  3. Present final spec to human for explicit `Status: Approved`.
- **Verification:** `spec.md` updated to `Status: Approved` by human; sessions recorded in `handoff.md`.

## Task 1 — Add `.github/sca-baseline.json`, `.github/workflows/ci.yml` & `.github/dependabot.yml`
- **Risk Tier:** Tier 3 (`.github/workflows/**`)
- **Files:** `.github/sca-baseline.json`, `.github/workflows/ci.yml`, `.github/dependabot.yml`, `Makefile`, `AGENTS.md`
- **Steps:**
  1. Generate `.github/sca-baseline.json` from current `npm audit --omit=dev --json` (`hono` + `xlsx` high GHSAs with `expires: "2027-01-31"`).
  2. Resolve and verify exact 40-char upstream commit SHAs for `actions/checkout` and `actions/setup-node` via `gh api repos/<owner>/<repo>/git/ref/tags/<tag>` (dereferencing annotated tags).
  3. Author `.github/workflows/ci.yml` with `permissions: contents: read`, PR `concurrency`, `timeout-minutes: 15`, Node `'22.x'`, `WRANGLER_SEND_METRICS: "false"`, and jobs:
     - `quality`: `make setup`, `make fmt`, `make lint`, `make test`.
     - `build-dry-run`: `make setup`, `make build`.
     - `sca`: `make setup`, baseline-gated `npm audit --omit=dev --json | jq` check + `if: always()` step writing summary table to `$GITHUB_STEP_SUMMARY`.
  4. Author `.github/dependabot.yml` for `github-actions` only.
  5. Update stale `Makefile` (`scan` comment) and `AGENTS.md` (advisory note + CI workflows).
- **Verification:** `actionlint`, `zizmor`, SHA-pinning grep, SCA positive + negative `jq` test, and `make fmt && make lint && make test && make build` all exit `0`.

## Task 2 — Add `.github/workflows/security.yml` (Gitleaks CLI + CodeQL v4)
- **Risk Tier:** Tier 3 (`.github/workflows/**`)
- **Files:** `.github/workflows/security.yml`
- **Steps:**
  1. Download and verify pinned Gitleaks release tarball (`sha256sum -c`); run local history scan (`gitleaks git --redact --exit-code 1`) and negative test (`gitleaks dir` on temp dir outside repo with fake token → exit `1`).
  2. Resolve and verify exact 40-char upstream commit SHAs for `actions/checkout` and `github/codeql-action` (v4) via `gh api`.
  3. Author `.github/workflows/security.yml` with `permissions: contents: read`, `concurrency`, `push`/`pull_request`/`schedule`/`workflow_dispatch` triggers, `secret-scan` (pinned Gitleaks CLI tarball + `sha256sum -c`, `fetch-depth: 0`, `timeout-minutes: 15`), and `codeql` (`build-mode: none`, `languages: ['javascript-typescript']`, `queries: security-extended`, scoped `security-events: write`, `timeout-minutes: 20`).
- **Verification:** `actionlint`, `zizmor`, SHA-pinning grep, upstream tag verification, and Gitleaks positive/negative runs all pass.

## Task 3 — Independent Cross-Vendor Adversarial Verification (Tier 3)
- **Risk Tier:** Tier 3 (Verification)
- **Steps:**
  1. Parent runs `make fmt`, `make lint`, `make test`, `make build`, `make doctor` (local-only), `git diff --name-only main...HEAD -- src migrations wrangler.toml`, `actionlint`, `zizmor`, SHA-pinning + `gh api` tag checks, and Gitleaks/SCA negative tests.
  2. Hand full diff + verification evidence to read-only cross-vendor auditor (`ai-delegate claude --prompt-id reviewer/adversarial-diff-review --spec ci-devsecops-pipelines --task T3 --tier 3`; read-only enforced automatically by `ai-delegate` for `reviewer/*`).
  3. Record verification evidence and delegation session IDs in `specs/ci-devsecops-pipelines/handoff.md`.
- **Verification:** Zero unresolved Critical/High findings from cross-vendor auditor; all local gates exit `0`.

## Task 4 — Human-Authorized Push & Live PR Verification (`Ask First`)
- **Risk Tier:** Tier 3 (External Publish — Requires Explicit Human Approval)
- **Steps:**
  1. Ask human permission before pushing `chore/ai-workflow-onboarding` and opening a PR to `main`.
  2. Verify live GitHub Actions runs for `ci.yml` (`quality`, `build-dry-run`, `sca` + step summary) and `security.yml` (`secret-scan`, `codeql`).
  3. Confirm CodeQL SARIF ingestion via `gh api repos/fededlV/finance-api/code-scanning/analyses` and record run URLs + conclusions in `handoff.md`.
- **Verification:** All live workflow jobs conclude `success` and SARIF analysis is recorded in `handoff.md`.
