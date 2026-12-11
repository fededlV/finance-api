# Spec: Adopt `oxlint` & `oxfmt` and Wire Makefile Tooling (`finance-api`)

- **Change:** `tooling-oxlint-oxfmt`
- **Status:** Approved
- **Risk Tier:** Tier 2 (Feature — adds `devDependencies` to `package.json`; zero High-Risk Surfaces touched)
- **Date:** `2026-12-10`

## 1. Goal & Scope

Establish fast, deterministic linting and formatting in `finance-api` using **Oxc** (`oxlint` + `oxfmt`) instead of ESLint/Prettier/Biome, and wire the unified `Makefile` contract (`lint`, `fmt`, `fmt-fix`) plus `AGENTS.md` documentation.

### In Scope
- Add `oxlint` and `oxfmt` as `devDependencies` in `package.json`.
- Add `.oxlintrc.json` tailored for TypeScript + Cloudflare Workers (`typescript`, `import`, `correctness: error`, `suspicious: warn`).
- Add `.oxfmtrc.json` with consistent formatting rules (`singleQuote: true`, `semi: true`, `tabWidth: 2`, `printWidth: 100`, ignoring `.wrangler/`, `node_modules/`, `dist/`).
- Add npm scripts (`lint`, `fmt`, `fmt:check`) in `package.json`.
- Wire `Makefile` targets:
  - `make lint` → runs `oxlint` and `npm run typecheck` (`tsc --noEmit`).
  - `make fmt` → runs `oxfmt --check`.
  - `make fmt-fix` → runs `oxfmt --write`.
- Format existing `src/**` files with `oxfmt` and resolve any `oxlint` correctness errors without altering runtime behavior or API contracts.
- Update `AGENTS.md` command table (`lint`, `fmt`) to reflect `oxlint` + `oxfmt`.

### Out of Scope
- Functional code refactors, bug fixes (e.g., `id: 0` fallback), or dependency security upgrades (`hono`, `zod`, `xlsx`).
- GitHub Actions CI/CD workflows (covered by `ci-devsecops-pipelines`, Tier 3).
- Automated test runner setup (covered by `characterization-tests`, Tier 2).

## 2. Acceptance Criteria

- **S1 — Clean Lint & Typecheck:**
  - *Given* the repository with `.oxlintrc.json` and `oxlint` installed,
  - *When* running `make lint`,
  - *Then* both `oxlint` and `tsc --noEmit` succeed and `make lint` exits with code `0`.

- **S2 — Format Check Mode (CI-safe):**
  - *Given* the formatted codebase and `.oxfmtrc.json`,
  - *When* running `make fmt`,
  - *Then* `oxfmt --check` reports zero unformatted files and exits with code `0`.

- **S3 — Format Violation Detection & Auto-fix:**
  - *Given* a deliberately misformatted TypeScript file under `src/`,
  - *When* running `make fmt`,
  - *Then* `make fmt` exits with a non-zero code; and after running `make fmt-fix`, `make fmt` exits with code `0`.

- **S4 — Zero Build Regression:**
  - *Given* all formatting and lint cleanups applied to `src/**`,
  - *When* running `make build`,
  - *Then* `wrangler deploy --dry-run` succeeds with exit code `0`.

- **S5 — Behavior Preservation:**
  - *Given* the diff on `src/**`,
  - *When* inspecting non-whitespace changes,
  - *Then* no HTTP route paths, status codes, Zod schemas, SQL queries, or balance calculations change behavior.

## 3. Risks & Mitigations

- **Large formatting diff:** Keep config/tooling setup in Commit 1 and baseline formatting/lint fixes in Commit 2 so reviewers can inspect mechanical formatting separately from any lint fixes.
- **No ESLint/Prettier remnants:** Verify neither ESLint nor Prettier packages or config files are introduced.
