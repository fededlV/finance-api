# Tasks: `api-auth-multiuser` (`finance-api`)

- **Spec:** [spec.md](./spec.md)
- **Risk Tier:** Tier 3 (Critical — all slices inherit Tier 3 governance, mandatory cross-vendor Spec-Challenge, `<= 400` authored changed lines per commit, and `make fmt && make lint && make test` green on every slice)

## Task Slices

### T0 — Cross-Vendor Spec-Challenge (Pre-Approval Gate)
- **Scope:**
  - Run read-only cross-vendor Spec-Challenge (`ai-delegate claude --prompt-id architect/spec-challenge`) against `specs/api-auth-multiuser/spec.md`, `tasks.md`, and `docs/adr/0001-multiuser-auth-and-cors.md`.
  - Fold all findings into the spec and re-run T0 until `READY FOR APPROVAL`.
  - Wait for explicit human `Status: Approved` before T1a.
- **Verification:** Spec-Challenge verdict `READY FOR APPROVAL` recorded in `handoff.md` + human `Status: Approved`.

### T1a — D1 Auth Migration (Safe Backup-Rebuild-Restore), Schema Snapshot & S7 Survival Test (`<= 400` lines)
- **Scope:**
  - Create `migrations/0002_add_auth_multiuser.sql` (`usuarios`, `refresh_tokens` with `familia_creado_en`, D1-safe backup→rebuild→restore of `periodos` preserving all child rows + `UNIQUE(usuario_id, mes, anio)` + `idx_periodos_usuario` + partial `idx_periodos_legacy_mes_anio`).
  - Sync `src/db/schema.sql`.
  - Add dedicated un-migrated `migrationTestDB` D1 database binding in `vitest.config.ts` and `tests/env.d.ts` (untouched by `tests/helpers/setup.ts`).
  - Add `tests/migration-survival.test.ts` covering S7 (`0000`+`0001` → insert rows in all 5 tables → apply `0002` → assert identical IDs/counts, `PRAGMA foreign_key_check` empty, `sqlite_sequence >= MAX(id)`, `ON DELETE CASCADE` still works, and normalized `sqlite_master` parity against `src/db/schema.sql`).
- **Verification:** `make fmt && make lint && make test`

### T1b — Env/Model Types, `.dev.vars.example` & Crypto Primitives (`<= 400` lines)
- **Scope:**
  - Update `src/types/env.d.ts` (`JWT_SECRET`, `ALLOWED_ORIGINS?`, `OWNER_EMAIL?`, `OWNER_CLAIM_TOKEN?`, `AUTH_RATE_LIMITER?: RateLimit`, `authUser?`) and `src/types/models.ts` (`Usuario`, `UsuarioPublico`, `Periodo.usuario_id`).
  - Add `.dev.vars.example` (never commit `.dev.vars`).
  - Implement `src/utils/crypto.ts` (PBKDF2-SHA256 `100_000` iterations, length-safe `timingSafeEqual`, malformed/high-iteration rejection, dummy hash, opaque refresh token, SHA-256 hex digest, `HS256` JWT sign/verify with `iss`/`aud`/`exp`/`iat` checks).
  - Add `tests/crypto.test.ts` covering password hashing, timing-safe edge cases, and JWT claim/algorithm validation on workerd.
- **Verification:** `make fmt && make lint && make test`

### T2a — Auth Endpoints, Workers Rate Limiting & S1/S2/S5 Tests (`<= 400` lines)
- **Scope:**
  - Add `[[ratelimits]]` (`AUTH_RATE_LIMITER`) to `wrangler.toml` (`limit = 20, period = 60` on prod default and `[env.preview]`; `limit = 100000, period = 60` on `[env.local]` so Wrangler emits zero warnings and Vitest never hits spurious `429`s).
  - Create `src/schemas/auth.schema.ts`, `src/services/auth.service.ts` (register with `claim_token` check before `409` + atomic `OWNER_EMAIL` backfill + `UNIQUE`→`409`, login with dummy PBKDF2 + opportunistic 7d cleanup, atomic refresh rotation with uniform `datetime()` UTC timestamps + `julianday()` SQL comparisons + 10s concurrent-retry grace window + reuse family revocation + 90d absolute lifetime, logout, logout-all, me), and `src/routes/auth.ts` (with optional `AUTH_RATE_LIMITER` `429` enforcement on `/register`, `/login`, `/refresh`).
  - Mount `/auth` in `src/index.ts` (no global guard yet so existing tests stay green in T2a).
  - Update `vitest.config.ts` (test `JWT_SECRET`, reserved `OWNER_EMAIL`, `OWNER_CLAIM_TOKEN`) and `tests/helpers/setup.ts` (`DELETE FROM refresh_tokens; DELETE FROM usuarios;`).
  - Add `tests/auth.test.ts` covering S1 (including `429` rate-limit via `app.request(..., { ...env, AUTH_RATE_LIMITER: { limit: async () => ({ success: false }) } as unknown as RateLimit })` and concurrent duplicate register), S2 (including `Promise.all` concurrent refresh + verifying `refresh_token_2` survives + D1-backdated `>= 10s` replay kills family + D1-backdated `> 90d` absolute lifetime), and S5 (`OWNER_EMAIL` + `OWNER_CLAIM_TOKEN` positive & negative cases).
- **Verification:** `make fmt && make lint && make test`

### T2b — Deny-by-Default `requireAuth`, Test Auth Harness & S3 Route Guard Tests (`<= 400` lines)
- **Scope:**
  - Create `src/middlewares/auth.middleware.ts` (deny-by-default with exact public `(method, normalizedPath)` allowlist: `GET /health`, `HEAD /health`, `POST /auth/{register,login,refresh,logout}`).
  - Mount `app.use('*', requireAuth)` in `src/index.ts` after `cors`.
  - Add `tests/helpers/auth.ts` and update existing 4 characterization test files (`crud-invariants`, `resumen`, `transacciones-export`, `health-and-errors`) to authenticate.
  - Add `tests/auth-guard.test.ts` covering S3 across every real protected route (including trailing-slash `/gastos/` and `GET`/`HEAD /health`).
- **Verification:** `make fmt && make lint && make test`

### T3a — Per-User Isolation: `periodos`, `resumen` & `transacciones/exportar` (`<= 400` lines)
- **Scope:**
  - Scope `src/services/periodos.service.ts` (all 4 SELECTs + INSERT in `getOrCreatePeriodoActual` + list/get/create/patch) and `src/routes/periodos.ts` by `usuarioId`.
  - Scope `src/services/resumen.service.ts` (`getResumenPeriodo`, `getComparativaPeriodo` including `previousPeriod` lookup, `getExportData`), `src/routes/resumen.ts`, and `src/routes/transacciones.ts` by `usuarioId`.
  - Add `tests/isolation-periodos-resumen.test.ts` verifying cross-user isolation on `periodos`, `resumen`, `comparativa` (B3), `exportar`, and `periodos/actual` rollover.
- **Verification:** `make fmt && make lint && make test`

### T3b — Per-User Isolation: `gastos` & `ingresos` (`<= 400` lines)
- **Scope:**
  - Scope `src/services/gastos.service.ts` + `src/routes/gastos.ts` and `src/services/ingresos.service.ts` + `src/routes/ingresos.ts` by `usuarioId` (including atomic `UPDATE` for `periodo_id` reassignment per I1 and `404 'Periodo no encontrado.'` contract).
  - Add `tests/isolation-gastos-ingresos.test.ts` verifying S4 matrix for `gastos` and `ingresos` (exact resource-specific 404 messages, `?periodo_id=<foreign>` empty list, atomic `periodo_id` move refusal).
- **Verification:** `make fmt && make lint && make test`

### T3c — Per-User Isolation: `ahorros` & `presupuestos` (`<= 400` lines)
- **Scope:**
  - Scope `src/services/ahorros.service.ts` + `src/routes/ahorros.ts` and `src/services/presupuestos.service.ts` + `src/routes/presupuestos.ts` (including `createOrReplacePresupuesto` re-read) by `usuarioId`.
  - Add `tests/isolation-ahorros-presupuestos.test.ts` verifying S4 matrix for `ahorros` and `presupuestos` (exact resource-specific 404 messages and `?periodo_id=<foreign>` empty list).
- **Verification:** `make fmt && make lint && make test`

### T4 — Hardened CORS Allowlist & Security Headers (`<= 400` lines)
- **Scope:**
  - Update `src/index.ts`: mount security headers middleware outermost (covering `200`, `204` preflight, `404`, `500`), replace permissive CORS with `ALLOWED_ORIGINS` allowlist (`credentials: false`, `allowHeaders: ['Content-Type', 'Authorization']`, `Vary: Origin`, empty allowlist denies all browser origins), and add `Cache-Control: no-store` on `/auth/*`, `/resumen/*`, and `/transacciones/exportar`.
  - Add `tests/cors-and-headers.test.ts` covering all S6 cases (preflight `OPTIONS /gastos` allowed/disallowed, empty `ALLOWED_ORIGINS`, native no-`Origin`, security headers on `200`/`204`/`404`/`500`, `no-store` on auth/resumen/export).
- **Verification:** `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build`

### T5 — Docs Sync & Cross-Vendor Adversarial Diff Review (`<= 400` lines)
- **Scope:**
  - Update `AGENTS.md` (including Domain Invariant #2: periods unique per `(usuario_id, mes, anio)`), `README.md`, `SETUP.md`, and `docs/reverse-spec-report.md` (document `/auth/*`, `[[ratelimits]]`, secrets, `ALLOWED_ORIGINS`, `404` foreign `periodo_id` contract change, ngrok header removal, and production rollout runbook).
  - Run read-only cross-vendor diff audit (`ai-delegate claude --prompt-id reviewer/adversarial-diff-review`) against `main..HEAD` + parent verification evidence.
  - Remediate any Critical/High findings and re-verify full quality gate.
- **Verification:** `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build` + Claude adversarial verdict PASS.
