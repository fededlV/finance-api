# Spec: Safe Seed Scripts & Documentation Sync (`finance-api`)

- **Change:** `safe-seed-scripts` (P0.6)
- **Status:** Approved
- **Risk Tier:** Tier 3 (Critical — modifies `src/db/seed.sql` and `seed.sql`, which match `**/seed.sql` in `AGENTS.md` High-Risk Surfaces, and adds a guarded D1 seeding wrapper script)
- **Date:** `2026-12-11`

## 1. Goal & Scope

Eliminate the risk of accidentally wiping the production D1 database (`misfinanzas-db`) via `src/db/seed.sql` or outdated README/SETUP commands, and synchronize `finance-api` documentation (`README.md`, `Funcionalidad.md`, `SETUP.md`, `QUICKSTART.md`, `.github/copilot-instructions.md`, `AGENTS.md`, `docs/reverse-spec-report.md`) with the actual implemented codebase.

> **Critical Discovery (Spec-Challenge B1):** In `wrangler.toml`, `env.local` currently shares the same `database_id` as the top-level production `misfinanzas-db` binding. Therefore, running `--env local --remote` would target **production**. `scripts/seed-d1.sh` enforces strict `--local` isolation for `local` and a `database_id` separation pre-check for `preview` (never printing any `database_id`), while assigning a dedicated `database_id` for `env.local` in `wrangler.toml` is tracked as a separate Tier 3 follow-up.

### In Scope
1. **Guarded Seed Wrapper (`scripts/seed-d1.sh`, mode `100755`):**
   - Executable bash script (`set -euo pipefail`) that is the sole documented entry point for running destructive test-data seeds or resetting test data.
   - **Working directory & environment hardening (I2):**
     - Resolves repo root via `CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd` and runs from repo root, passing `--config wrangler.toml` explicitly to `wrangler`.
     - Unsets `CLOUDFLARE_ENV` (`unset CLOUDFLARE_ENV`) before invoking `wrangler` so caller environment variables cannot override `--env`.
     - **Zero passthrough (B1):** Never forwards raw caller arguments to `wrangler`; builds the command strictly from the validated allowlist below.
   - **Strict CLI argument parsing (I2):**
     - Supports `--env local|preview` (and rejects `--env=value` unless explicitly parsed cleanly — support both `--env <val>` and `--env=<val>`, rejecting repeated `--env`, repeated `--mode`, missing values, or any unknown flag including `--remote`, `--preview`, `--config`, `--persist-to`, `-y`, or positional arguments with exit code `2`).
     - `--env local|preview` is **required** (missing, empty, `prod`, `production`, `default`, or any other value exits `2`).
     - `--mode seed|reset|minimal` (optional, default `seed`; repeated or unknown values exit `2`):
       - `seed`: executes `--file=src/db/seed.sql` (destructive test dataset).
       - `minimal`: executes `--file=seed.sql` (non-destructive `INSERT OR IGNORE` of period ID 1; intentionally allowed on `preview` without `--i-know-this-wipes-preview` because it cannot delete or overwrite existing rows).
       - `reset`: executes `--command "DELETE FROM presupuestos; DELETE FROM gastos; DELETE FROM ingresos; DELETE FROM ahorros; DELETE FROM periodos; DELETE FROM sqlite_sequence WHERE name IN ('periodos','gastos','ingresos','ahorros','presupuestos');"` (leaves `categorias` intact).
     - `--i-know-this-wipes-preview`:
       - **Mandatory** whenever `--env preview` is combined with `--mode seed` or `--mode reset` (missing → exit `2`).
       - **Rejected** when combined with `--env local` (exit `2` to prevent confusing/sloppy invocations).
     - `--dry-run`: prints the exact constructed `npx --no-install wrangler d1 execute ...` single-line command to stdout and exits `0` without executing `wrangler`.
   - **Hardcoded allowlist mapping & `wrangler.toml` pre-check (B1):**
     - `local` → DB `misfinanzas-db-local`, always `--config wrangler.toml --env local --local` (and **never** `--remote`).
     - `preview` → DB `misfinanzas-db-preview`, always `--config wrangler.toml --env preview --remote`.
     - **Preview `database_id` pre-check (B1):** Before running (and even on `--dry-run` unless overridden? Run on every `--env preview` invocation!), parse `wrangler.toml` to extract the top-level `database_id` and `[env.preview]` `database_id`. If either is missing or if they are equal, exit `2` with a generic error message (`Refusing to target preview: preview database_id matches production or is missing.`) **without printing either `database_id` value** (preserving `AGENTS.md` Never rule).
2. **Harden `src/db/seed.sql` & `seed.sql`:**
   - Update `src/db/seed.sql` header comments:
     - Remove all `npx wrangler d1 execute misfinanzas-db ... --remote` commands.
     - Add an explicit `LOCAL / PREVIEW ONLY — NEVER RUN AGAINST PRODUCTION misfinanzas-db` banner documenting `./scripts/seed-d1.sh --env local` and `./scripts/seed-d1.sh --env preview --i-know-this-wipes-preview`.
     - Ensure header comments contain **no semicolons (`;`)** (B2) so simple statement splitting in tests is unambiguous.
   - Update `src/db/seed.sql` cleanup statements to include `DELETE FROM ingresos;` and include `'ingresos'` in `DELETE FROM sqlite_sequence WHERE name IN ('periodos', 'gastos', 'ingresos', 'ahorros', 'presupuestos');`.
   - Add a `LOCAL / PREVIEW ONLY` warning header (with no semicolons) to root `seed.sql` while preserving its `INSERT OR IGNORE` SQL.
3. **Automated Tests & CI Wiring (`tests/seed-scripts.test.ts`, `scripts/test-seed-d1.sh`, `Makefile`):**
   - **Vitest D1 SQL execution (`vitest.config.ts`, `tests/env.d.ts`, `tests/seed-scripts.test.ts`) (B2, B3):**
     - Load `src/db/seed.sql` and `seed.sql` in `vitest.config.ts` via `node:fs/promises` (`readFile`) and inject them into `miniflare.bindings` as `TEST_SEED_SQL` and `TEST_MINIMAL_SEED_SQL` (same pattern as `TEST_MIGRATIONS`; declare in `tests/env.d.ts` without touching `src/types/env.d.ts`).
     - Test database is bootstrapped from `migrations/` via `tests/helpers/setup.ts` (not `src/db/schema.sql`).
     - Strip `--` comment lines, split on `;`, and execute statements via `env.financeDB.batch(statements.map(s => env.financeDB.prepare(s)))` (skipping `PRAGMA foreign_keys = ON` only if step 0 of T2 confirms miniflare rejects `PRAGMA` inside `batch()`, in which case run it via `prepare().run()` or verify support first).
     - **Falsifiable `ingresos` reset check (B3):** Insert a periodo and an `ingresos` row before running `TEST_SEED_SQL`, then assert after seeding that `ingresos` count is `0`, `sqlite_sequence` has **no** row for `'ingresos'` (which would fail without `'ingresos'` in `seed.sql`), all 8 `categorias` remain intact, and the expected `periodos` (3), `gastos` (15), `ahorros` (6), and `presupuestos` (14) rows exist. Also verify `TEST_MINIMAL_SEED_SQL` runs cleanly and is idempotent.
   - **CLI guard test suite (`scripts/test-seed-d1.sh`, mode `100755`) wired into `Makefile` `test` target (I1):**
     - Update `Makefile` `test` target to run `npm test` AND `./scripts/test-seed-d1.sh` so CI (`make test`) automatically runs the CLI guard tests without modifying `.github/workflows/**`.
     - Verify all refusal cases (exit `2`), preview confirmation gate, preview-vs-prod `database_id` collision refusal (using a temporary fixture config or isolated test without printing real IDs), repeated/unknown flags, `CLOUDFLARE_ENV` immunity, and exact dry-run lines.
4. **Documentation Sync (`docs-sync`, split into T3a and T3b per I5):**
   - **T3a (Commands, Seed/Migrations & Governance Docs):**
     - Update `README.md`, `SETUP.md`, `QUICKSTART.md`, `.github/copilot-instructions.md` to replace all direct `schema.sql` bootstrap commands with `npx wrangler d1 migrations apply <db> --env <env> [--local|--remote]` (noting `src/db/schema.sql` is a synchronized snapshot) and replace all `seed.sql` commands with `./scripts/seed-d1.sh --env local` (with explicit `--env local|preview` on every `wrangler d1` command).
     - Update `AGENTS.md` (add `scripts/seed-d1.sh` entry point, remove stale "upsert claim is wrong" parenthetical once fixed, update `schema.sql`/`seed.sql` descriptions to include `ingresos`) and `docs/reverse-spec-report.md` (mark resolved rows).
     - Add `scripts/` to the `README.md` project tree and update dev scripts to `make fmt`, `make lint`, `make test`, `make scan`, `make build`.
   - **T3b (Domain & API Behavior Docs):**
     - Update `README.md`, `Funcionalidad.md`, and `.github/copilot-instructions.md`:
       - `POST /presupuestos`: returns `409 Conflict` on duplicate `(periodo_id, categoria_id)` (not upsert); update limits via `PATCH /presupuestos/:id`.
       - Balance formula: `total_ingresado = dinero_inicial + SUM(ingresos)`; `saldo_disponible = total_ingresado - SUM(gastos) - SUM(ahorros ARS)` (USD savings excluded from ARS balance); month-over-month comparison compares gastos and ahorros ARS.
       - Missing endpoints: `/ingresos` CRUD (`GET`, `GET /:id`, `POST`, `PATCH /:id`, `DELETE /:id`), `GET /transacciones/exportar?periodo_id=`, `GET/PATCH /periodos/:id`, `PATCH/DELETE /presupuestos/:id`.
       - Column types: `INTEGER` cents (`tipo_cambio_usd` is the only `REAL`).
       - Timezone: `GET /periodos/actual` uses UTC month/year.

### Out of Scope
- Modifying `migrations/**`, `src/db/schema.sql`, `wrangler.toml` (dedicated `env.local` `database_id` is a separate Tier 3 follow-up), `src/types/env.d.ts`, or `.github/workflows/**`.
- Authentication, CORS restriction, or API runtime code changes (`api-access-control`, P1).
- Executing any real `wrangler d1 execute` (local or remote): **agents may only run `--dry-run` and Vitest; any real database execution — even against `--env local` — is performed by a human** (I6).

## 2. Acceptance Criteria

- **S1 — Strict Argument Validation & Production Hard-Refusal (`scripts/seed-d1.sh`):**
  - *Given* `scripts/seed-d1.sh`,
  - *When* invoked with no args, `--env prod`, `--env production`, `--env ""`, `--env local --env preview`, `--mode invalid`, `--remote`, `--preview`, `--config foo`, `--persist-to /tmp`, `-y`, `--env local --i-know-this-wipes-preview`, or any unknown/positional argument,
  - *Then* it exits with status `2` and prints an error to stderr without invoking `wrangler`.

- **S2 — Preview Confirmation Gate & `database_id` Separation Check:**
  - *Given* `scripts/seed-d1.sh`,
  - *When* invoked with `--env preview` or `--env preview --mode reset` without `--i-know-this-wipes-preview`,
  - *Then* it exits with status `2` and explains the required flag.
  - *When* invoked with `--env preview --i-know-this-wipes-preview --dry-run` against a `wrangler.toml` whose `[env.preview]` `database_id` differs from top-level production,
  - *Then* it exits `0` and stdout matches the exact line:
    `npx --no-install wrangler d1 execute misfinanzas-db-preview --config wrangler.toml --env preview --remote --file=src/db/seed.sql`
  - *When* `[env.preview]` `database_id` equals the top-level production `database_id`,
  - *Then* it exits `2` without printing either `database_id`.
  - *When* invoked with `--env preview --mode minimal --dry-run` (non-destructive `INSERT OR IGNORE`),
  - *Then* it exits `0` without requiring `--i-know-this-wipes-preview` and prints the exact `misfinanzas-db-preview --config wrangler.toml --env preview --remote --file=seed.sql` command.

- **S3 — Exact Local Dry-Run & Falsifiable Ephemeral D1 Execution:**
  - *Given* `scripts/seed-d1.sh --env local --dry-run` (even with `CLOUDFLARE_ENV=production` in the environment),
  - *Then* it exits `0` and stdout matches the exact line:
    `npx --no-install wrangler d1 execute misfinanzas-db-local --config wrangler.toml --env local --local --file=src/db/seed.sql` (contains `--local`, never `--remote`).
  - *Given* `--env local --mode reset --dry-run` and `--env local --mode minimal --dry-run`,
  - *Then* both exit `0`, contain `--config wrangler.toml --env local --local`, never contain `--remote`, and `reset` includes `ingresos`.
  - *Given* an ephemeral local D1 database migrated via `migrations/` with a pre-existing `periodos` + `ingresos` row,
  - *When* `TEST_SEED_SQL` (`src/db/seed.sql`) is executed in Vitest,
  - *Then* it succeeds with zero SQL errors, `ingresos` has `0` rows, `sqlite_sequence` has **no** row for `'ingresos'`, all 8 `categorias` remain intact, and `periodos` (3), `gastos` (15), `ahorros` (6), `presupuestos` (14) are seeded.
  - *When* `TEST_MINIMAL_SEED_SQL` (`seed.sql`) is executed twice in Vitest,
  - *Then* both executions succeed cleanly and period `id = 1` exists once.

- **S4 — Zero Unsafe Seed or Unscoped `wrangler d1` Commands in Docs & Scripts (I3):**
  - *Given* `src/db/seed.sql`, `seed.sql`, `README.md`, `Funcionalidad.md`, `SETUP.md`, `QUICKSTART.md`, and `.github/copilot-instructions.md`,
  - *When* grepping for `misfinanzas-db.*seed\.sql`, `seed\.sql.*--remote`, or `d1 execute.*schema\.sql`,
  - *Then* zero matches exist.
  - *And* every `wrangler d1` command in those docs explicitly passes `--env local` or `--env preview` (or explicitly documents production `migrations apply` with a clear warning where applicable — no bare `d1 execute misfinanzas-db`).

- **S5 — Full Local & CI Quality Gate Passes:**
  - *Given* the completed changes (with `scripts/seed-d1.sh` and `scripts/test-seed-d1.sh` committed as mode `100755`),
  - *When* running `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build`,
  - *Then* all commands exit `0` with zero warnings/errors (`make test` runs both Vitest and `./scripts/test-seed-d1.sh`).

## 3. Risks & Mitigations

- **`env.local` shares production `database_id` in `wrangler.toml` (B1):** Mitigated by hardcoding `--local` for `local`, forbidding any caller arg passthrough, and adding exact dry-run assertions that `--remote` never appears for `local`. Follow-up Tier 3 ticket recommended to separate `env.local` `database_id`.
- **Accidental destructive run during agent execution (I6):** Agents only run `--dry-run` and Vitest ephemeral D1. Real seeding is strictly human-executed.
- **Miniflare `PRAGMA foreign_keys = ON` behavior (B2):** Step 0 of T2 verifies whether miniflare accepts `PRAGMA foreign_keys = ON` inside `D1Database.batch()` before finalizing the test helper.
- **Rollback path:** Revert commits cleanly with `git revert`; no migrations or production state are touched.
