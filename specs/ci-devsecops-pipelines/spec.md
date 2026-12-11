# Spec: CI & DevSecOps Pipelines (`finance-api`)

- **Change:** `ci-devsecops-pipelines`
- **Status:** Approved
- **Risk Tier:** Tier 3 (Critical — touches High-Risk Surface `.github/workflows/**`)
- **Date:** `2026-12-11`

## 1. Goal & Scope

Establish automated GitHub Actions CI and DevSecOps security pipelines for `finance-api` so every push and pull request targeting `main` is verified through the unified `Makefile` command contract (`fmt`, `lint`, `test`, `build`, `scan`) alongside secret scanning (Gitleaks CLI) and SAST (CodeQL), without exposing production Cloudflare credentials or performing automated deployments.

> **Governance note:** Workflow checks are advisory on GitHub until the repository owner enables branch protection required checks and `sha_pinning_required` (human `Ask First` security settings, out of scope for this change).

### In Scope
- Add `.github/workflows/ci.yml` triggered on `push` (`main`), `pull_request` (`main`), and `workflow_dispatch`:
  - Top-level least-privilege `permissions: contents: read` and PR `concurrency` cancellation (`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`).
  - Node.js `'22.x'` (`vitest` requires `^22.12.0`; `actions/setup-node` with `cache: 'npm'`) and `actions/checkout` with `persist-credentials: false`.
  - Explicit `timeout-minutes` on every job (`15` for `quality`, `build-dry-run`, and `sca`).
  - **`quality` job:** Runs `make setup` (`npm ci`), `make fmt` (`oxfmt --check`), `make lint` (`oxlint` + `tsc --noEmit`), and `make test` (`vitest run` against ephemeral local D1).
  - **`build-dry-run` job:** Runs `make setup` and `make build` (`wrangler deploy --env="" --dry-run --outdir .wrangler/dry-run`) with `WRANGLER_SEND_METRICS: "false"` and zero Cloudflare API tokens or remote uploads.
  - **`sca` job (Baseline-Gated):** Commits `.github/sca-baseline.json` listing the exact pre-existing production high/critical GHSA IDs (`3` unique high GHSAs across `2` packages as of `2026-12-11`: `hono` `GHSA-88fw-hqm2-52qc` with fix available, `xlsx` `GHSA-4r6h-8v6p-xvw6` & `GHSA-5pgg-2g8v-p4x9` with no npm fix; `zod` is not flagged), each with an `expires` date (`2027-01-31` pending P0.4 `deps-security-update`). Both `make scan` and CI `sca` invoke `scripts/sca-gate.sh` (without running `npm ci` install scripts in CI), validating non-empty JSON and **failing (`exit != 0`) on empty/malformed output, any unlisted high/critical GHSA, or any expired baseline entry**, and writing a summary table to `$GITHUB_STEP_SUMMARY` in an `if: always()` step.
- Add `.github/workflows/security.yml` triggered on `push` (`main`), `pull_request` (`main`), weekly `schedule` (`0 6 * * 1`), and `workflow_dispatch`:
  - Top-level `permissions: contents: read` and `concurrency` group (`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`).
  - **`secret-scan` job (Gitleaks CLI, `timeout-minutes: 15`):** Checks out full history (`fetch-depth: 0`, `persist-credentials: false`), downloads a pinned Gitleaks release tarball verified via `sha256sum -c`, and runs `gitleaks git --redact --exit-code 1` using default secret rules (API tokens, private keys, credentials, generic high-entropy secrets — does not flag `wrangler.toml` D1 `database_id` UUIDs allowed by `AGENTS.md`). Requires zero `GITHUB_TOKEN` or PR write permissions.
  - **`codeql` job (SAST, `timeout-minutes: 20`):** Scoped job `permissions: actions: read, contents: read, security-events: write`. Runs `github/codeql-action/init` (`languages: ['javascript-typescript']`, `build-mode: none`, `queries: security-extended`) and `github/codeql-action/analyze` pinned to v4 full commit SHAs. Precondition: GitHub CodeQL default setup remains `not-configured`.
- Add `.github/dependabot.yml` scoped exclusively to `package-ecosystem: "github-actions"` (weekly schedule) so pinned action SHAs receive automated update PRs.
- Supply-chain hardening across all workflows:
  - Pin every third-party `uses:` reference to a **full 40-character commit SHA** with an inline version comment (e.g. `# v4.2.2`), verified against upstream tags via `gh api`.
  - No `pull_request_target`, no `write-all` permissions, no secrets referenced in PR workflows, no `${{ github.event.* }}` interpolated inside `run:` blocks.
- Update stale docs/comments in `Makefile` (`scan` comment) and `AGENTS.md` (command table + CI workflow documentation).

### Out of Scope
- Automated Cloudflare Workers deployment (`wrangler deploy`) or D1 remote migrations — production deploys remain human-authorized (`Ask First`).
- Enabling GitHub branch protection, required status checks, or repo-level `sha_pinning_required` (human `Ask First` repository security configuration).
- Remediating the pre-existing `hono` / `xlsx` advisories — tracked in P0.4 `deps-security-update`.
- Modifying application source (`src/**`), migrations (`migrations/**`), or `wrangler.toml`.

## 2. Acceptance Criteria

- **S1 — Quality & Dry-Run Build Pipeline Parity:**
  - *Given* `.github/workflows/ci.yml` configured with Node `'22.x'` and the `Makefile` contract,
  - *When* running `make fmt && make lint && make test && WRANGLER_SEND_METRICS=false make build` locally with Cloudflare env vars unset and isolated `HOME`/`XDG_CONFIG_HOME`, and in GitHub Actions on a PR,
  - *Then* all commands exit with code `0` without Cloudflare credentials.

- **S2 — Baseline-Gated SCA Blocks New or Expired Vulnerabilities:**
  - *Given* `.github/sca-baseline.json` and the `sca` job in `.github/workflows/ci.yml`,
  - *When* tested against (a) current `npm audit --omit=dev --json` and (b) a synthetic audit JSON containing an unlisted GHSA or an expired baseline entry,
  - *Then* (a) exits `0` and writes a summary table via an `if: always()` step to `$GITHUB_STEP_SUMMARY`, while (b) exits non-zero.

- **S3 — Secret Scanning (Gitleaks CLI) Enforced with Negative Proof:**
  - *Given* `.github/workflows/security.yml` using the SHA-256-verified Gitleaks CLI binary with `fetch-depth: 0`,
  - *When* (a) `gitleaks git --redact --exit-code 1` runs on this repository's history and (b) `gitleaks dir --no-banner --exit-code 1` runs on a temporary directory outside the repo containing a synthetic fake token,
  - *Then* (a) exits `0` and (b) exits `1`.

- **S4 — SAST (CodeQL) Uploads SARIF on PR:**
  - *Given* `fededlV/finance-api` is a public repo with CodeQL default setup `not-configured` and `.github/workflows/security.yml` runs `codeql` (`build-mode: none`, `javascript-typescript`, `security-extended`),
  - *When* the human-authorized verification PR runs in GitHub Actions,
  - *Then* the `codeql` job completes with conclusion `success` and `gh api repos/fededlV/finance-api/code-scanning/analyses` confirms SARIF ingestion.

- **S5 — Workflow Supply-Chain & Static Security Audit:**
  - *Given* all YAML files under `.github/workflows/`,
  - *When* validated with:
    1. `go run github.com/rhysd/actionlint/cmd/actionlint@<pinned>` (exit `0`),
    2. `uvx zizmor@<pinned> .github/workflows` (exit `0`, zero script injection / permission / unpinned findings),
    3. SHA-pinning grep (`grep -En 'uses:\s' .github/workflows/*.yml` — every line matches `@[0-9a-f]{40}\s+#\s+v`), and
    4. Upstream tag verification via `gh api repos/<owner>/<repo>/git/ref/tags/<tag>` (dereferencing annotated tags) matching each pinned SHA,
  - *Then* all checks pass, top-level `permissions` is `contents: read`, `persist-credentials: false` is set on every checkout, and zero secrets or `pull_request_target` triggers are referenced.

- **S6 — Zero High-Risk Application Side Effects:**
  - *Given* the full P0.3 diff,
  - *When* running `git diff --name-only main...HEAD -- src migrations wrangler.toml` and `make fmt && make lint && make test && make build && make doctor` (local-only; `make doctor` is not a CI job),
  - *Then* the diff command prints nothing and all local gates exit with code `0`.

## 3. Risks & Mitigations

- **CodeQL & Gitleaks prerequisites (Confirmed):** `fededlV/finance-api` is a **public, personal** GitHub repository with CodeQL default setup `not-configured` — CodeQL SARIF upload works natively without GHAS, and the SHA-256-verified Gitleaks CLI binary requires no `GITHUB_TOKEN` or license.
- **Pre-existing SCA advisories:** Baseline-gating via `.github/sca-baseline.json` with `expires` dates avoids blocking PRs on known `hono`/`xlsx` advisories while immediately failing CI on any *new* high/critical advisory or expired exception.
- **Unpinned actions / imposter commits / token over-privilege:** Mitigated by 40-char SHA pinning verified against upstream tags via `gh api`, `.github/dependabot.yml` for `github-actions`, `zizmor` + `actionlint`, `contents: read` top-level permissions, and `persist-credentials: false`.
- **Rollback path:** Revert the P0.3 commits with `git revert` and, if needed immediately on GitHub, disable the workflow via `gh workflow disable <workflow-file>`.
