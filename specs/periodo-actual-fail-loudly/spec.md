# Spec: Periodo Actual & Resumen Fail Loudly (`finance-api`)

- **Change:** `periodo-actual-fail-loudly` (P0.5)
- **Status:** Approved
- **Risk Tier:** Tier 2 (Feature — changes error-handling contract on existing routes `/periodos/actual` and `/resumen/:periodo_id`; zero Tier 3 High-Risk Surfaces touched)
- **Date:** `2026-12-11`

## 1. Goal & Scope

Eliminate silent error swallowing and fake `id: 0` / zeroed fallback payloads in `GET /periodos/actual` (`src/routes/periodos.ts`) and `GET /resumen/:periodo_id` (`src/routes/resumen.ts`) so that missing D1 bindings, missing periods, and database failures propagate proper HTTP error responses (`404` / `500` / `503`) through the global `errorHandler` instead of returning HTTP `200` with fabricated data.

### In Scope
1. **`GET /periodos/actual` (`src/routes/periodos.ts`):**
   - Remove `fallbackPeriodo` (`id: 0`) and the silent `try/catch` block.
   - If `!c.env.financeDB`, throw `new AppError('Base de datos no disponible.', 503)`.
   - Call `await getOrCreatePeriodoActual(c.env.financeDB)` directly and return `c.json({ data }, 200)`.
   - Let `AppError` (e.g., `500` `'No se pudo crear el periodo actual.'`) and unexpected D1 exceptions propagate to the global `errorHandler` (`{ error }` with `5xx`).
2. **`GET /resumen/:periodo_id` (`src/routes/resumen.ts`):**
   - Remove `fallbackResumen` and the silent `try/catch` block, matching `GET /resumen/:periodo_id/comparativa`.
   - Call `await getResumenPeriodo(c.env.financeDB, periodoId)` directly and return `c.json(data, 200)`.
   - When `periodoId` does not exist, `getResumenPeriodo` throws `AppError('Periodo no encontrado.', 404)` → HTTP `404` `{ error: 'Periodo no encontrado.' }`.
   - When D1 fails, unexpected errors propagate to `errorHandler` → HTTP `500` `{ error: 'Internal Server Error' }`.
3. **Automated Tests (`tests/`):**
   - Add tests verifying:
     - `GET /periodos/actual` returns `200` with a persisted period (`id > 0`) on healthy D1.
     - `GET /periodos/actual` returns `503` `{ error }` when `financeDB` binding is missing (never `200` with `id: 0`).
     - `GET /periodos/actual` returns `500` `{ error }` when `financeDB` throws an unexpected error (never `200` with `id: 0`).
     - `GET /resumen/:periodo_id` returns `404` `{ error: 'Periodo no encontrado.' }` when the period does not exist (never `200` with zeroed fallback).
     - `GET /resumen/:periodo_id` returns `400` `{ error }` on invalid `periodo_id` and `500` `{ error }` when `financeDB` throws.

### Out of Scope
- Changing `src/index.ts`, `src/middlewares/error.middleware.ts`, `wrangler.toml`, or D1 migrations/schema.
- Changing UTC calendar month semantics or rollover formula in `getOrCreatePeriodoActual`.
- Modifying balance calculations in `src/services/resumen.service.ts`.

## 2. Acceptance Criteria

- **S1 — `GET /periodos/actual` Never Returns Fake `id: 0`:**
  - *Given* a request to `GET /periodos/actual` when `financeDB` is missing,
  - *When* the Worker handles the request,
  - *Then* it responds with HTTP `503` and `{ error: 'Base de datos no disponible.' }`.
  - *Given* a request to `GET /periodos/actual` when D1 throws an error,
  - *When* the Worker handles the request,
  - *Then* it responds with HTTP `500` and `{ error: 'Internal Server Error' }`.

- **S2 — `GET /periodos/actual` Happy Path Preserved:**
  - *Given* a healthy D1 database,
  - *When* calling `GET /periodos/actual`,
  - *Then* it responds with HTTP `200`, `{ data }` containing a persisted period with `id > 0`.

- **S3 — `GET /resumen/:periodo_id` Fails Loudly on Missing Period & DB Error:**
  - *Given* a non-existent positive integer `periodo_id` (e.g., `999999`),
  - *When* calling `GET /resumen/999999`,
  - *Then* it responds with HTTP `404` and `{ error: 'Periodo no encontrado.' }` (never HTTP `200` with zeroed totals).
  - *Given* a failing D1 binding,
  - *When* calling `GET /resumen/1`,
  - *Then* it responds with HTTP `500` and `{ error: 'Internal Server Error' }`.

- **S4 — Full Local Quality & Dry-Run Build Gate:**
  - *Given* the completed changes,
  - *When* running `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build`,
  - *Then* all commands exit `0` with zero warnings/errors.

## 3. Risks & Mitigations

- **Client coupling (`finance-app`):** Previously, `finance-app` relied on catching `404` or `id: 0` in `fetchDatos`. This change is paired with `finance-app`'s `store-reliability-refactor` spec, which removes `id: 0` synthesis and surfaces real API errors in `state.error`.
- **Error response envelope:** No middleware changes are required; `src/middlewares/error.middleware.ts` already serializes `AppError` to `{ error, details? }` and unknown errors to `500 { error: 'Internal Server Error' }`.
