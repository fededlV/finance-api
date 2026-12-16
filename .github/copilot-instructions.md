# Copilot Instructions for MisFinanzas API

## Build, test, and lint commands

- Install deps: `make setup` (`npm ci`)
- Run locally (Cloudflare Worker): `npm run dev`
- Format check / fix: `make fmt` / `make fmt-fix` (`oxfmt`)
- Lint + typecheck (strict TS): `make lint` (`oxlint` + `tsc --noEmit` + `wrangler.toml` D1 isolation guard)
- Automated tests (Vitest + local D1 + seed and D1 isolation guard tests): `make test`
- Dry-run bundle build: `make build`
- SCA security scan: `make scan`
- Deploy (production, Ask First): `npm run deploy`
- Regenerate Cloudflare binding types: `npm run cf-typegen`

Health check:

- `curl -X GET http://127.0.0.1:8787/health`

D1 setup commands used by this project:

- Apply migrations (local): `npx wrangler d1 migrations apply misfinanzas-db-local --env local --local`
- Seed sample data (local only via guarded wrapper): `./scripts/seed-d1.sh --env local`

## High-level architecture

- Runtime is **Cloudflare Workers** with **Hono**. Entry point is `src/index.ts`.
- Request flow is: **route handler** (`src/routes/*`) -> optional **validateBody** middleware (`src/middlewares/validate.middleware.ts`) -> **service layer** (`src/services/*`) -> **D1 SQL**.
- `validateBody` parses JSON and stores parsed input in `c.set('validatedBody', ...)`; routes read it via `c.get('validatedBody')`.
- `AppError` in `src/middlewares/error.middleware.ts` is the domain error mechanism; global `app.onError(errorHandler)` converts it to `{ error, details? }` responses.
- Most endpoints return `{ data: ... }`; `/resumen` endpoints are intentionally different and return the object directly.
- SQL is split by concern:
  - CRUD services (`gastos`, `ingresos`, `ahorros`, `periodos`, `presupuestos`, `categorias`) use direct D1 queries.
  - `src/services/resumen.service.ts` performs aggregate/reporting queries (including `db.batch` for grouped reads).
  - `src/routes/transacciones.ts` exports period transactions as OOXML `.xlsx` using `fflate` (`src/utils/xlsx.ts`).

## Key conventions (repo-specific)

- Monetary values (`monto`, `dinero_inicial`, `monto_limite`) are stored and validated as **integer cents** (`INTEGER` columns in D1, `z.number().int().positive()` in Zod; value * 100). `tipo_cambio_usd` is the only `REAL` column.
- Error contract conventions:
  - App/domain errors: `{ error: string, details?: unknown }` with meaningful 4xx/5xx status.
  - Validation errors use Zod flatten output via `AppError('Error de validacion.', 422, error.flatten())`.
  - Invalid path/query IDs are treated as 400 using route-local positive-integer parsing.
- Route modules keep HTTP concerns (params/status/response shape), while services own SQL and DB constraint mapping (e.g., UNIQUE/FOREIGN KEY/CHECK -> 409/400).
- Patch operations require at least one field; empty patch payloads return 400 (validated in schemas and/or services).
- `GET /periodos/actual` auto-creates the current period using **UTC month/year** and handles unique-race conflicts by re-querying.
