# Spec: Characterization Test Suite (`finance-api`)

- **Change:** `characterization-tests`
- **Status:** Approved
- **Risk Tier:** Tier 2 (Feature — adds test `devDependencies` and `tests/**`; zero High-Risk Surfaces touched)
- **Date:** `2026-12-10`

## 1. Goal & Scope

Build a fast, deterministic characterization test suite for `finance-api` running against an ephemeral local D1 database via **Vitest + `@cloudflare/vitest-pool-workers`** so all upcoming refactors (P0.4 hardening, P1 multi-user/accounts/double-entry) have an automated safety net.

### In Scope
- Add `vitest` (`^4.1.0`) and `@cloudflare/vitest-pool-workers` as `devDependencies` in `package.json`.
- Configure `vitest.config.ts` using `@cloudflare/vitest-pool-workers/config` with `migrations/` applied to an isolated in-memory D1 instance (`financeDB` binding) per test run — never touching remote/production D1 and without modifying `wrangler.toml`.
- Add test setup helper (`tests/helpers/db.ts`) to apply D1 migrations and reset tables between tests.
- Add characterization tests covering core domain invariants:
  1. `tests/health-and-errors.test.ts`: `GET /health` (`200`), invalid numeric `:id` (`400`), Zod validation errors (`422` with `{ error, details }`), non-existent resource (`404`), duplicate budget `(periodo_id, categoria_id)` (`409`).
  2. `tests/resumen.test.ts`: Balance formula (`total_ingresado = dinero_inicial + SUM(ingresos)`, `saldo_disponible = total_ingresado - SUM(gastos) - SUM(ahorros ARS)`), USD savings excluded from ARS balance, budget percentage calculation, category breakdown, and month-over-month `comparativa`.
  3. `tests/crud-invariants.test.ts`: Integer cents validation (rejects floats/zero/negatives with `422`), CRUD lifecycle for `periodos`, `gastos`, `ingresos`, `ahorros`, `presupuestos`, `ON DELETE CASCADE` on period deletion, and `GET /transacciones/exportar` returning an XLSX binary response.
- Wire `npm test` (`vitest run`), `make test`, and `make test-diff` in `Makefile`, and update `AGENTS.md` command table.

### Out of Scope
- Fixing existing bugs (e.g., `/periodos/actual` `id: 0` fallback, auth/CORS, `xlsx` replacement) — those are dedicated P0.4 specs that will build on this suite.
- GitHub Actions CI workflow (P0.3 `ci-devsecops-pipelines`, Tier 3).

## 2. Acceptance Criteria

- **S1 — Full Suite Passes Offline on Ephemeral D1:**
  - *Given* `vitest` and `@cloudflare/vitest-pool-workers` configured with `migrations/`,
  - *When* running `make test`,
  - *Then* all characterization tests execute against an isolated local D1 instance and exit with code `0`.

- **S2 — Domain Invariants Protected:**
  - *Given* seeded test data with ARS and USD savings, incomes, expenses, and budgets,
  - *When* `tests/resumen.test.ts` and `tests/crud-invariants.test.ts` run,
  - *Then* assertions verify integer-cent rejection of floats, exact ARS balance exclusion of USD savings, `409` on duplicate budgets, `422` Zod error shape, and `ON DELETE CASCADE` cleanup.

- **S3 — Targeted Diff Tests Wired:**
  - *Given* the updated `Makefile`,
  - *When* running `make test-diff`,
  - *Then* Vitest runs targeted tests (or exits cleanly with `--passWithNoTests`) and exits with code `0` instead of the `TODO` stub.

- **S4 — Existing Quality Gates Preserved:**
  - *Given* all new test files and config,
  - *When* running `make fmt && make lint && make build`,
  - *Then* all three commands exit with code `0`.

## 3. Risks & Mitigations

- **High-Risk Surface boundary:** Do not edit `wrangler.toml`, `src/index.ts`, `src/middlewares/**`, or `migrations/**`. Load existing `wrangler.toml` read-only from `vitest.config.ts` with `environment: 'local'`.
- **Test isolation:** Truncate/reset user tables between test cases so tests are order-independent and repeatable.
