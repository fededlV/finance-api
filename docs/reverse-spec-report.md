# Reverse-Spec Report (In-Progress Onboarding)

- **Repository:** `finance-api` (MisFinanzas API)
- **Date:** `2026-12-10`
- **Prompt Used:** `architect/reverse-spec@v1` (read-only; manual run by Claude Code)
- **Scope:** `src/**`, `migrations/**`, `wrangler.toml`, `package.json`, `README.md`, `Funcionalidad.md`, `SETUP.md`, `QUICKSTART.md`, `.github/copilot-instructions.md`.

## 1. Verified Command Contract

| Verb | Verified Command | Evidence (`file:line`) |
| :--- | :--- | :--- |
| `setup` | `npm ci` | `package-lock.json` present; `Makefile` `setup` |
| `test` | **None** — no runner, no test files | `package.json:4-9` (no `test` script) |
| `lint` | `npm run typecheck` → `tsc --noEmit` (typecheck, not lint) | `package.json:6` |
| `build` | `npx wrangler deploy --dry-run --outdir .wrangler/dry-run` | `wrangler.toml:2` (`main = "src/index.ts"`) |
| `dev` | `npm run dev` → `wrangler dev` | `package.json:5` |
| `deploy` | `npm run deploy` → `wrangler deploy --minify` (**production**, default env) | `package.json:7` |

## 2. Reconstructed Architecture & Retroactive ADRs

- **ADR-R1 — Cloudflare Workers + Hono + D1.** Single Worker, one D1 binding `financeDB` across three environments (default = production, `preview`, `local`). Evidence: `wrangler.toml`, `src/types/env.d.ts`.
- **ADR-R2 — Layered route → validate → service → D1.** Routes own HTTP, services own SQL and map SQLite constraint errors to `AppError` (FK → 400, CHECK → 400, UNIQUE → 409). Evidence: `src/services/presupuestos.service.ts:86-97`.
- **ADR-R3 — Money as integer cents.** `INTEGER` columns with `CHECK(monto > 0)` and `z.number().int().positive()`. Evidence: `migrations/0000_init_schema.sql`, `src/schemas/gasto.schema.ts:9`.
- **ADR-R4 — Period-centric model with cascade delete.** All records reference `periodos(id) ON DELETE CASCADE`. Evidence: `migrations/0000_init_schema.sql`.
- **ADR-R5 — D1 migrations as schema source** (`migrations/0000`, `0001`), plus a hand-maintained full snapshot in `src/db/schema.sql`. Currently in sync (verified by diff).
- **ADR-R6 — Aggregations via `db.batch`** in `resumen.service.ts` (single round-trip per report).
- **ADR-R7 — No authentication layer.** No auth middleware exists; access control (if any) must live outside the Worker.

## 3. Doc-vs-Code Discrepancies

| Area | Documented Behavior | Actual Code Behavior (`file:line`) | Risk |
| :--- | :--- | :--- | :--- |
| Security | — (not documented) | No authentication on any route; CORS reflects **any** `Origin` with `credentials: true` (`src/index.ts:17-28`). Every financial record is readable/writable by anyone who knows the URL, unless protected upstream (e.g. Cloudflare Access). | **Resolved** (P1.1 `api-auth-multiuser`) |
| Seed | `src/db/seed.sql` "recommended usage" runs against `misfinanzas-db --remote` | That is the **production** database; the script wipes `periodos`, `gastos`, `ahorros`, `presupuestos` (`src/db/seed.sql:5,8`). | **Resolved** (P0.6 `safe-seed-scripts`) |
| Current period | Returns the current period | On any DB error `GET /periodos/actual` swallows it and returns a fake period `id: 0` with HTTP 200 (`src/routes/periodos.ts:44`); same pattern in `src/routes/resumen.ts:26`. Clients may write records against period `0`. | **Resolved** (P0.5 `periodo-actual-fail-loudly`) |
| Budgets | "Upsert" on create (`README.md:16`, `Funcionalidad.md` §4) | Duplicate `(periodo_id, categoria_id)` returns `409` (`src/services/presupuestos.service.ts:95`). | **Resolved** (P0.6 `docs-sync`) |
| Balance | `Saldo = Dinero Inicial - Gastos - Ahorros ARS` (`Funcionalidad.md:55`) | Also adds `ingresos`: `dinero_inicial + SUM(ingresos) - gastos - ahorros ARS` (`src/services/resumen.service.ts:153-154`). | **Resolved** (P0.6 `docs-sync`) |
| Comparison | Compares month-over-month performance | Ignores `ingresos` entirely; only spending and ARS savings (`src/services/resumen.service.ts:52`). | **Resolved** (P0.6 `docs-sync`, documented) |
| Schema bootstrap | Create DB with `src/db/schema.sql` (`README.md:52`, `SETUP.md:55`, `QUICKSTART.md:30`) | Production schema is versioned in `migrations/`. Running the snapshot bypasses `d1_migrations` tracking, so later `migrations apply` may re-run or skip. | **Resolved** (P0.6 `docs-sync`) |
| Column types | Amount columns are `REAL` (`.github/copilot-instructions.md:35`) | They are `INTEGER` (`migrations/0000_init_schema.sql`). | **Resolved** (P0.6 `docs-sync`) |
| Endpoints | Table in `Funcionalidad.md` §4 | Missing: `/ingresos` CRUD, `GET /transacciones/exportar`, `GET/PATCH /periodos/:id`, `PATCH/DELETE /presupuestos/:id`. | **Resolved** (P0.6 `docs-sync`) |
| Timezone | "Current calendar month" | Uses UTC (`src/services/periodos.service.ts:50-51`); in Argentina (UTC-3) the new month starts at 21:00 local time on the last day. | **Resolved** (P0.6 `docs-sync`, documented) |
| Dependencies | — | `make scan` (2026-12-10) fails with 3 **high** advisories in prod deps: `hono`, `zod`, `xlsx`. | **Resolved** (P0.4 `deps-security-update`, 0 high/critical) |

## 4. Recommended Next Specs

1. `api-access-control` (**Tier 3**): Decide and implement how the API is protected (Cloudflare Access, API key, or user auth) and restrict CORS to known origins.
2. `characterization-tests` (**Tier 2**): Add Vitest + `@cloudflare/vitest-pool-workers` with a local D1, covering `resumen.service.ts` money math and the error contract before any refactor. Wires `make test`.
3. `periodo-actual-fail-loudly` (**Tier 2**): Remove the fake `id: 0` fallback in `/periodos/actual` and `/resumen`; return a proper 5xx.
4. `safe-seed-scripts` (**Tier 3**): Rewrite seed usage to target `--env local|preview` only and guard against production.
5. `docs-sync` (**Tier 1**): Fix README/Funcionalidad/SETUP/copilot-instructions discrepancies above (budgets, balance formula, endpoints, migrations, column types).
6. `deps-security-update` (**Tier 2**): Bump `hono` and `zod` to patched versions; replace npm `xlsx` with the SheetJS CDN build or another writer. Needs `characterization-tests` first.
7. `tooling-fmt-lint` (**Tier 1**): Adopt Biome for `fmt`/`lint`.
