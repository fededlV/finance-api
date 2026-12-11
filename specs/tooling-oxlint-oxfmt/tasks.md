# Tasks: `tooling-oxlint-oxfmt` (`finance-api`)

> Vertical, reviewable slices (`<= 400` authored changed lines per commit). Wait for `spec.md` `Status: Approved` before executing.

## Task 1 — Install `oxlint` & `oxfmt` and add configs + Makefile wiring
- **Risk Tier:** Tier 2
- **Files:** `package.json`, `package-lock.json`, `.oxlintrc.json`, `.oxfmtrc.json`, `Makefile`, `AGENTS.md`
- **Steps:**
  1. Install `oxlint` and `oxfmt` as `devDependencies` (`npm install -D oxlint oxfmt`).
  2. Create `.oxlintrc.json` for TypeScript + Cloudflare Workers (`ignorePatterns`: `node_modules/`, `.wrangler/`, `dist/`).
  3. Create `.oxfmtrc.json` (`printWidth: 100`, `tabWidth: 2`, `semi: true`, `singleQuote: true`, `ignorePatterns`: `node_modules/`, `.wrangler/`, `dist/`, `package-lock.json`).
  4. Add `lint`, `fmt`, and `fmt:check` scripts in `package.json`.
  5. Wire `lint`, `fmt`, and `fmt-fix` targets in `Makefile`.
  6. Update `AGENTS.md` command table (`lint`, `fmt`).
- **Verification:** `npx oxlint --version && npx oxfmt --version`

## Task 2 — Apply baseline `oxfmt` formatting and resolve `oxlint` errors
- **Risk Tier:** Tier 2
- **Files:** `src/**/*.ts`
- **Steps:**
  1. Run `make fmt-fix` to format `src/**`.
  2. Run `make lint` and fix any `oxlint` errors without altering runtime behavior.
  3. Re-run `make fmt`, `make lint`, and `make build`.
- **Verification:**
  - `make fmt` (exit `0`)
  - `make lint` (exit `0`)
  - `make build` (exit `0`)

## Task 3 — Independent Read-Only Verification
- **Risk Tier:** Tier 2
- **Steps:**
  1. Parent runs `make fmt`, `make lint`, `make build`, and `git diff --stat`.
  2. Hand evidence + diff to read-only verifier (`adversarial-verifier` / `jd-judge-*`) to confirm zero runtime regressions and all `S1–S5` criteria met.
