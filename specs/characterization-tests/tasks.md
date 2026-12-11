# Tasks: `characterization-tests` (`finance-api`)

> Vertical, reviewable slices (`<= 400` authored changed lines per commit). Wait for `spec.md` `Status: Approved` before executing.

## Task 1 — Configure Vitest + `@cloudflare/vitest-pool-workers` & Makefile
- **Risk Tier:** Tier 2
- **Files:** `package.json`, `package-lock.json`, `vitest.config.ts`, `tests/helpers/db.ts`, `Makefile`, `AGENTS.md`, `tsconfig.json` (if needed for test types)
- **Steps:**
  1. Install `vitest` (`^4.1.0`) and `@cloudflare/vitest-pool-workers` as `devDependencies`.
  2. Create `vitest.config.ts` reading `migrations/` via `readD1Migrations` and binding local D1 (`financeDB`) without modifying `wrangler.toml`.
  3. Create `tests/helpers/db.ts` to apply migrations and clean tables between tests.
  4. Add `test` and `test:diff` scripts to `package.json`; wire `make test` and `make test-diff` in `Makefile`; update `AGENTS.md`.
- **Verification:** `make test` runs with zero config errors.

## Task 2 — Author characterization tests (`health`, `errors`, `resumen`, `crud`)
- **Risk Tier:** Tier 2
- **Files:** `tests/health-and-errors.test.ts`, `tests/resumen.test.ts`, `tests/crud-invariants.test.ts`
- **Steps:**
  1. Write `tests/health-and-errors.test.ts` covering `/health`, `400`, `404`, `409`, and `422` response shapes.
  2. Write `tests/resumen.test.ts` covering balance math, USD exclusion, category percentages, budgets, and month-over-month comparison.
  3. Write `tests/crud-invariants.test.ts` covering integer-cent validation, CRUD flows, cascade delete, and `/transacciones/exportar`.
  4. Run `make fmt-fix && make fmt && make lint && make test && make test-diff && make build`.
- **Verification:** All commands exit `0`.

## Task 3 — Independent Read-Only Verification
- **Risk Tier:** Tier 2
- **Steps:**
  1. Parent runs `make fmt`, `make lint`, `make test`, `make test-diff`, `make build`, `make doctor`.
  2. Hand evidence + diff to read-only verifier (`jd-judge-a`) to confirm non-tautological assertions and all `S1–S4` criteria met.
