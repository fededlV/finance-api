# Project Agent Rules (`AGENTS.md`)

> Single source of project-specific commands, high-risk surfaces, architecture layout, and agent boundaries for **AI-Workflow**.

## Project Context

- **What:** `finance-api` — serverless REST backend for the MisFinanzas mobile app (personal finance: monthly periods, expenses, incomes, savings, budgets, reports, XLSX export).
- **Status:** In production. Single owner. Characterization test suite wired (`make test`).
- **Stack:** Cloudflare Workers + Hono 4 + TypeScript (strict) + Cloudflare D1 (SQLite) + Zod 4 + Wrangler 4. `fflate` is used for OOXML `.xlsx` export.
- **Language convention:** Domain identifiers, DB tables/columns, routes and user-facing error messages are in **Spanish** (`gastos`, `periodo_id`, `'Periodo no encontrado.'`). Keep that convention when extending the domain; workflow docs and comments stay in English.

## Commands

Unified 10-verb Command Contract (`just` primary, `make` fallback — local, hooks, and CI run the exact same verbs). This repo uses **`make`** (`just` is not installed):

| Verb | Purpose | Command | Status |
| :--- | :--- | :--- | :--- |
| `setup` | Install deps / bootstrap local dev env | `make setup` | Wired (`npm ci`) |
| `lint` | Static analysis & style checks | `make lint` | Wired (`oxlint` + `tsc --noEmit` + `./scripts/check-wrangler-db-isolation.sh`) |
| `fmt` | Format check (`fmt-fix` to auto-format) | `make fmt` | Wired (`oxfmt --check`; `make fmt-fix` runs `oxfmt --write`) |
| `test` | Full automated test suite | `make test` | Wired (`vitest run` + `@cloudflare/vitest-plugin` local D1 + `./scripts/test-seed-d1.sh` + `./scripts/test-wrangler-db-isolation.sh`) |
| `test-diff` | Fast targeted tests + diff coverage/mutation | `make test-diff` | Wired (`vitest run --changed --passWithNoTests`) |
| `build` | Compile / bundle / build artifacts | `make build` | Wired (`wrangler deploy --dry-run`, no upload) |
| `scan` | Local DevSecOps checks (SCA) | `make scan` | Wired (`./scripts/sca-gate.sh` against `.github/sca-baseline.json`; CI adds Gitleaks + CodeQL) |
| `e2e` | End-to-end / browser / integration suite | `make e2e` | **TODO** — no integration suite |
| `release` | Dry-run / package release (human-authorized) | `make release` | Dry-run only; real deploy is `npm run deploy` (Ask First) |
| `doctor` | Project-level environment & contract check | `make doctor` | Wired (toolchain + `ai-workflow doctor`; warnings do not fail it) |

A `TODO` verb exits non-zero on purpose: never report it as passing.

### Project-specific commands

- Local dev server: `npm run dev` (Worker on `http://127.0.0.1:8787`, smoke check `GET /health`).
- Regenerate binding types after changing `wrangler.toml`: `npm run cf-typegen`.
- D1 environments (binding `financeDB` in all of them):
  - **Production** — default env, database `misfinanzas-db`. Any `wrangler` command **without** `--env` targets production.
  - **Preview** — `--env preview`, database `misfinanzas-db-preview`.
  - **Local** — `--env local`, database `misfinanzas-db-local`.
- Schema changes go through migrations: `npx wrangler d1 migrations create <db> <name>`, apply locally with `npx wrangler d1 migrations apply misfinanzas-db-local --env local --local`.
- Test-data seeding (local/preview only; never production) goes through `./scripts/seed-d1.sh --env local` (or `--env preview --i-know-this-wipes-preview`). Agents may only run `--dry-run` and Vitest; real DB seeding is human-executed.

## High-Risk Surfaces

Touching **any** path or domain below automatically classifies the change as **Tier 3 (Critical)**:

```globs
**/auth/**
**/migrations/**
**/db/*.sql
**/db/schema.*
**/*schema*.sql
**/seed.sql
**/wrangler.toml
**/wrangler.json
**/wrangler.jsonc
**/serverless.*
**/vercel.json
**/sst.config.*
**/samconfig.toml
.github/workflows/**
.gitlab-ci.yml
Dockerfile*
infra/**
terraform/**
k8s/**
helm/**
src/index.ts
src/middlewares/**
src/types/env.d.ts
```

- Authentication, authorization, permissions, credentials, and secrets handling
- Database migrations, schema changes, or destructive data transformations
- Public API contracts, external webhooks, or shared configuration schemas
- CI/CD pipelines, deployment manifests, installers, and runtime environment scripts
- **Project-specific:**
  - Global HTTP pipeline (`src/index.ts`): CORS policy, route mounting, error handler wiring.
  - Error/validation contract (`src/middlewares/**`): response shape `{ error, details? }` and status codes consumed by the mobile app.
  - Worker bindings (`src/types/env.d.ts`, `wrangler.toml`): a wrong binding or database id hits production data.
  - Any command or script that targets the production D1 database (`misfinanzas-db`, or `--remote` without `--env`).

**Minimum Tier 2** (approved spec required, even if no glob matches):

- Monetary calculations and reports: `src/services/resumen.service.ts` (balance, savings %, budget usage, month-over-month comparison) and `src/routes/transacciones.ts` (XLSX export).
- Response shape changes on any existing route (breaking change for the mobile client).
- Dependency additions or major upgrades in `package.json`.

## Domain Invariants

Changes MUST preserve these unless an approved spec says otherwise:

1. **Money is integer cents.** Every amount (`monto`, `dinero_inicial`, `monto_limite`) is an `INTEGER` in D1 and an integer in Zod (`z.number().int().positive()`). `$1.250,50` → `125050`. Never introduce floats for stored amounts. `tipo_cambio_usd` is the only `REAL` value.
2. **Everything hangs from a period (scoped per user).** `gastos`, `ingresos`, `ahorros` and `presupuestos` reference `periodos(id)` with `ON DELETE CASCADE`, and `periodos` references `usuarios(id)` with `ON DELETE CASCADE`. A period is unique per `(usuario_id, mes, anio)`. Referencing a foreign or non-existent `periodo_id` on child resources returns `404` (`'Periodo no encontrado.'`).
3. **Balance formula** (`resumen.service.ts`): `total_ingresado = dinero_inicial + SUM(ingresos)`; `saldo_disponible = total_ingresado - SUM(gastos) - SUM(ahorros ARS)`. USD savings never affect the ARS balance.
4. **One budget per category per period** (`UNIQUE(periodo_id, categoria_id)`). `POST /presupuestos` on an existing pair returns `409`; change a limit with `PATCH /presupuestos/:id`.
5. **Current period uses UTC** month/year (`getUTCMonth`), and `GET /periodos/actual` auto-creates it.
6. **Response envelope:** CRUD endpoints return `{ data }`; `/resumen/*` returns the object directly; errors return `{ error, details? }`. Validation errors are `422` with Zod `flatten()` details; invalid ids are `400`.
7. **Layering:** `routes/*` own HTTP concerns (params, status, shape) → `validateBody` → `services/*` own SQL and constraint mapping → D1. No SQL in routes.
8. **`env.local` D1 is local-only.** The `[[env.local.d1_databases]]` `database_id` must stay the sentinel `00000000-0000-4000-8000-000000000000` so `--env local --remote` fails closed, and the production, preview, and local ids must stay pairwise distinct. `preview_database_id` is rejected in `env.local` and `env.preview`, because Wrangler uses it as the database for `wrangler dev`. Enforced by `scripts/check-wrangler-db-isolation.sh` (`make lint`).

## Structure

- `src/index.ts`: Hono app, outermost security headers, `ALLOWED_ORIGINS` CORS allowlist, deny-by-default `requireAuth`, route mounting, `/health`, global error handler.
- `src/routes/`: One Hono router per resource (`auth`, `categorias`, `periodos`, `gastos`, `ingresos`, `ahorros`, `presupuestos`, `resumen`, `transacciones`).
- `src/services/`: D1 queries and business rules per resource (all domain queries scoped by `usuario_id`); `auth.service.ts` owns multi-user auth/refresh rotation; `resumen.service.ts` holds aggregations and export data.
- `src/schemas/`: Zod request schemas (`auth`, `create*`, `put*`, `patch*`).
- `src/middlewares/`: `requireAuth`, `validateBody`, and `AppError` + `errorHandler`.
- `src/utils/`: `crypto.ts` (PBKDF2-SHA256 100k, `HS256` JWT, opaque refresh tokens) and `xlsx.ts`.
- `src/types/`: Worker `Env` bindings and domain models.
- `migrations/`: D1 migrations (**source of truth** for the schema, applied in order).
- `src/db/schema.sql`: Synchronized full schema reference snapshot (must stay in sync with `migrations/`; bootstrap DBs via `wrangler d1 migrations apply`, not `d1 execute`).
- `src/db/seed.sql`: **Destructive** test-data seed (wipes periods, expenses, incomes, savings, budgets; resets `sqlite_sequence`). Local/preview only via `./scripts/seed-d1.sh`.
- `seed.sql`: Minimal non-destructive seed (`INSERT OR IGNORE` period id 1). Local/preview only via `./scripts/seed-d1.sh --env local --mode minimal`.
- `scripts/`: Repo guard & DevSecOps scripts (`sca-gate.sh`, `seed-d1.sh`, `test-seed-d1.sh`, `check-wrangler-db-isolation.sh`, `test-wrangler-db-isolation.sh`).
- `tests/`: Characterization test suite (Vitest + `@cloudflare/vitest-plugin` against ephemeral local D1).
- `.github/workflows/`: GitHub Actions CI (`ci.yml`: fmt, lint, test, dry-run build, baseline-gated SCA) and DevSecOps (`security.yml`: Gitleaks CLI + CodeQL SAST), plus `.github/dependabot.yml` (`github-actions`).
- `specs/`: Change specifications (`specs/<change>/{spec.md,tasks.md,handoff.md}`)
- `docs/adr/`: Architectural Decision Records (`NNNN-<slug>.md`)
- `docs/reverse-spec-report.md`: Onboarding audit of docs vs. code and recommended specs.
- `GLOSSARY.md`: Project ubiquitous domain language

## Boundaries

- **Always:**
  - Triage every change into `Tier 1 | Tier 2 | Tier 3` using `## High-Risk Surfaces`.
  - Require `specs/<change>/spec.md` with `Status: Approved` before executing Tier 2/3 implementation tasks.
  - Keep work-unit commits reviewable (`<= 400` authored changed lines) with Conventional Commits.
  - When this repo tracks `docs/error-log.md` (or `ERRORES.md`), append an entry after resolving any non-trivial build, pipeline, infra, or runtime failure (root cause, fix, prevention; omit secrets/PII).
  - Run `make fmt`, `make lint`, `make test`, and `make build` before declaring any code change done.
  - Pass `--env local` or `--env preview` explicitly to every `wrangler d1` command.
  - Ship schema changes as a new file in `migrations/` and mirror it in `src/db/schema.sql` in the same change.
- **Ask First:**
  - Destructive database operations, production deployments, or external publishing (`git push`, PR creation, releases).
  - Modifying security/permission configs or shared environment state.
  - `npm run deploy`, `wrangler deploy` without `--dry-run`, and any `wrangler d1 ... --remote` against `misfinanzas-db`.
  - Editing an already-applied migration file (add a new migration instead).
- **Never:**
  - Allow a reviewer/verifier subagent (`adversarial-verifier`) to edit source files.
  - Pass `--dangerously-skip-permissions` or `--yolo` to delegated CLI runs.
  - Commit secrets, tokens, or unverified test claims.
  - Run `src/db/seed.sql` (or its cleanup `DELETE` command) against the production database.
  - Print or commit real (non-sentinel) D1 `database_id` values or Cloudflare account identifiers outside `wrangler.toml`.
