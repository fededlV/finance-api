# Spec: Multi-User Authentication, Data Isolation & CORS Hardening (`finance-api`)

- **Change:** `api-auth-multiuser` (P1.1)
- **Status:** Approved (human, `2026-12-11`); **Amendment 1: Approved** (human, `2026-12-22`, see §4); **Amendment 2: Approved** (human, `2026-12-22`, see §5)
- **Risk Tier:** Tier 3 (Critical — modifies `migrations/**`, `src/db/schema.sql`, `src/index.ts`, `src/middlewares/**`, `src/types/env.d.ts`, `wrangler.toml`, and adds `src/routes/auth.ts` / `src/services/auth.service.ts` / `src/middlewares/auth.middleware.ts`, matching multiple High-Risk Surfaces in `AGENTS.md`)
- **Date:** `2026-12-11`
- **ADR:** [docs/adr/0001-multiuser-auth-and-cors.md](../../docs/adr/0001-multiuser-auth-and-cors.md)

## 1. Goal & Scope

Protect all financial data in `finance-api` with first-party multi-user authentication (email + password with PBKDF2-SHA256, short-lived `HS256` JWT access tokens, D1-backed rotating opaque refresh tokens with reuse detection and absolute session lifetime, and Cloudflare Workers native Rate Limiting on `/auth/*`), enforce strict per-user data isolation (`usuario_id`) across every resource to prevent IDOR, safely backfill existing production periods for the owner via `OWNER_EMAIL` + `OWNER_CLAIM_TOKEN`, and replace the permissive wildcard-reflecting CORS configuration with an explicit allowlist (`ALLOWED_ORIGINS`) plus security response headers.

### In Scope

1. **Database Migration (`migrations/0002_add_auth_multiuser.sql`) & `src/db/schema.sql` Sync (B1, I7):**
   - Add `usuarios` table:
     - `id INTEGER PRIMARY KEY AUTOINCREMENT`
     - `email TEXT NOT NULL UNIQUE COLLATE NOCASE`
     - `password_hash TEXT NOT NULL`
     - `nombre TEXT NOT NULL`
     - `creado_en TEXT NOT NULL DEFAULT (datetime('now'))`
     - `modificado_en TEXT DEFAULT NULL`
   - Add `refresh_tokens` table (I4):
     - `id INTEGER PRIMARY KEY AUTOINCREMENT`
     - `usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE`
     - `token_hash TEXT NOT NULL UNIQUE` (SHA-256 hex digest; raw token never stored)
     - `familia_id TEXT NOT NULL` (UUID for token-rotation family reuse detection)
     - `familia_creado_en TEXT NOT NULL DEFAULT (datetime('now'))` (SQLite `YYYY-MM-DD HH:MM:SS` UTC; for 90-day absolute family lifetime)
     - `expira_en TEXT NOT NULL` (SQLite `datetime()` UTC format `YYYY-MM-DD HH:MM:SS`, e.g. `datetime('now', '+30 days')` — all timestamp comparisons use `julianday()` in SQL to avoid ISO `'T'` vs space format mismatch)
     - `revocado_en TEXT DEFAULT NULL` (SQLite `datetime('now')` UTC format)
     - `creado_en TEXT NOT NULL DEFAULT (datetime('now'))`
     - Indexes: `idx_refresh_tokens_usuario ON refresh_tokens(usuario_id)`, `idx_refresh_tokens_familia ON refresh_tokens(familia_id)`.
   - **Safe `periodos` table rebuild (B1 — D1 transaction-safe backup → rebuild → restore):**
     - Because Cloudflare D1 runs every migration inside an implicit transaction, `PRAGMA foreign_keys = OFF` is ignored and `PRAGMA defer_foreign_keys = ON` does NOT prevent `ON DELETE CASCADE` on `DROP TABLE periodos`.
     - Therefore `0002_add_auth_multiuser.sql` MUST execute under `PRAGMA defer_foreign_keys = ON;`:
       1. Back up all 4 child tables: `CREATE TABLE gastos_bak AS SELECT * FROM gastos;`, `CREATE TABLE ingresos_bak AS SELECT * FROM ingresos;`, `CREATE TABLE ahorros_bak AS SELECT * FROM ahorros;`, `CREATE TABLE presupuestos_bak AS SELECT * FROM presupuestos;`.
       2. Create `periodos_new` with `usuario_id INTEGER DEFAULT NULL REFERENCES usuarios(id) ON DELETE CASCADE` and `UNIQUE(usuario_id, mes, anio)`.
       3. Copy all existing `periodos` preserving `id`: `INSERT INTO periodos_new (id, usuario_id, mes, anio, dinero_inicial, tipo_cambio_usd, creado_en) SELECT id, NULL, mes, anio, dinero_inicial, tipo_cambio_usd, creado_en FROM periodos;`.
       4. `DROP TABLE periodos;` and `ALTER TABLE periodos_new RENAME TO periodos;`.
       5. Restore all 4 child tables preserving exact `id`s (`INSERT INTO <child> SELECT * FROM <child>_bak;` for `gastos`, `ingresos`, `ahorros`, `presupuestos`) and `DROP TABLE <child>_bak;`.
       6. Create `idx_periodos_usuario ON periodos(usuario_id)` and partial unique index `CREATE UNIQUE INDEX IF NOT EXISTS idx_periodos_legacy_mes_anio ON periodos(mes, anio) WHERE usuario_id IS NULL;` (I7 — preserves uniqueness for legacy NULL-owner rows during the migration-to-deploy window).
     - Note: Rebuilding `periodos` sets its `sqlite_sequence` value to `MAX(id)`, which is safe because there is no `DELETE /periodos` endpoint.
   - Mirror the exact resulting schema in `src/db/schema.sql`.
   - Keep `src/db/seed.sql` and `seed.sql` compatible (`usuario_id` defaults to `NULL`, `tests/seed-scripts.test.ts` continues to pass).

2. **Crypto & Token Primitives (`src/utils/crypto.ts`, zero new npm dependencies):**
   - **Password Hashing (Web Crypto API — Cloudflare Workers native):**
     - `PBKDF2` with `SHA-256`, `100_000` iterations (Cloudflare Workers Web Crypto maximum), 16-byte random salt (`crypto.getRandomValues`), 32-byte derived key.
     - Storage format: `pbkdf2_sha256$100000$<base64url-salt>$<base64url-hash>`.
     - Constant-time comparison: check equal byte length first (return `false` on mismatch so `crypto.subtle.timingSafeEqual` never throws — M2), then compare with `crypto.subtle.timingSafeEqual`.
     - Stored hash parser validates format and rejects iterations `> 100_000` or malformed hashes by returning `false` (fail closed `401`, never `500` — M2).
     - Dummy verification helper for non-existent users during login to mitigate timing-based user enumeration.
   - **Access Tokens (`hono/jwt` — M1):**
     - Signed with `HS256` using `env.JWT_SECRET`.
     - Fail closed with `500` (`Configuracion de autenticacion invalida.`) if `env.JWT_SECRET` is missing or shorter than 32 characters.
     - TTL: `900` seconds (15 minutes).
     - Payload claims: `sub` (stringified `usuario.id`), `email`, `type: 'access'`, `iss: 'finance-api'`, `aud: 'finance-app'`, `iat`, `exp`.
     - Verification uses `verify(token, secret, { alg: 'HS256', iss: 'finance-api', aud: 'finance-app' })` AND explicitly asserts `typeof payload.exp === 'number'`, `typeof payload.iat === 'number'`, `payload.type === 'access'`, and `sub` parses to a positive integer (M1 — `hono/jwt` skips `exp` if absent).
   - **Refresh Tokens:**
     - 32 cryptographically random bytes encoded as `base64url`.
     - Stored in `refresh_tokens.token_hash` as SHA-256 hex digest.
     - Sliding TTL: `30` days (`2_592_000` seconds), capped at an **absolute family lifetime of `90` days** from `familia_creado_en` (I4).

3. **Auth Endpoints & Workers Rate Limiting (`src/routes/auth.ts`, `src/services/auth.service.ts`, `src/schemas/auth.schema.ts`, `wrangler.toml`):**
   - **Cloudflare Workers Native Rate Limiting (`[[ratelimits]]`, I6, R3-B1, R4-B1):**
     - Because `finance-api` runs on `*.workers.dev` (no custom zone for WAF rules), add native `[[ratelimits]]` binding `AUTH_RATE_LIMITER` in `wrangler.toml` (`namespace_id = "1001"`):
       - Production default & `[env.preview]`: `simple = { limit = 20, period = 60 }`.
       - `[env.local]`: `simple = { limit = 100000, period = 60 }` (defined on `env.local` so Wrangler 4 does not emit a non-inherited-binding warning, while preventing spurious `429`s during Vitest runs).
     - Typed as `AUTH_RATE_LIMITER?: RateLimit` in `src/types/env.d.ts` (if undefined in any custom environment, the check is bypassed cleanly as a fallback).
     - Enforce rate limiting on `POST /auth/login`, `POST /auth/register`, and `POST /auth/refresh` keyed by `${path}:${c.req.header('CF-Connecting-IP') ?? 'unknown'}`. When `AUTH_RATE_LIMITER` is present and `limit()` returns `{ success: false }`, return `429` `{ error: 'Demasiadas solicitudes. Intenta nuevamente en un minuto.' }` with `Retry-After: 60`.
   - Public routes (allowlisted in `requireAuth`):
     - `POST /auth/register`: validates `{ email, password, nombre, claim_token? }` (`email` trimmed + lowercased, valid email; `password` 8–128 chars for input hygiene; `nombre` 1–100 chars trimmed; optional `claim_token` string).
       - **Protected `OWNER_EMAIL` backfill (B2) — checked BEFORE duplicate-email lookup:** Normalize both `email` and `env.OWNER_EMAIL` with `.trim().toLowerCase()`. When `env.OWNER_EMAIL` is non-empty and matches the registering email:
         - `env.OWNER_CLAIM_TOKEN` MUST also be configured and `body.claim_token` MUST match it via constant-time comparison; if missing or wrong, reject immediately with `403` (`Token de reclamacion invalido.`) before checking whether the email already exists — preventing takeover, squatting, and email-existence leakage for the owner.
         - When matched, insert the user and claim legacy periods (`UPDATE periodos SET usuario_id = last_insert_rowid() WHERE usuario_id IS NULL`) atomically via `db.batch`.
       - Duplicate email (including SQLite `UNIQUE constraint failed` from simultaneous sign-ups) returns `409` (`El email ya esta registrado.`).
       - Never place `OWNER_EMAIL` or `OWNER_CLAIM_TOKEN` in `wrangler.toml` `[vars]` (secrets / `.dev.vars` only).
       - Returns `201` `{ data: { usuario: { id, email, nombre, creado_en }, access_token, refresh_token, expires_in: 900 } }`.
     - `POST /auth/login`: validates `{ email, password }`. On missing user (after dummy PBKDF2 work) or invalid password, returns generic `401` (`Credenciales invalidas.`). Inserts refresh token with `expira_en = datetime('now', '+30 days')` (same on `/auth/register`) and opportunistically cleans up stale refresh tokens (`DELETE FROM refresh_tokens WHERE usuario_id = ? AND julianday('now') - julianday(COALESCE(revocado_en, expira_en)) > 7`, M5). Returns `200` `{ data: { usuario: { id, email, nombre, creado_en }, access_token, refresh_token, expires_in: 900 } }`.
     - `POST /auth/refresh`: validates `{ refresh_token }`. Looks up `token_hash` (computing age/expiry via SQL `julianday()` on uniform `datetime()` UTC timestamps — R3-I1):
       - If not found, expired (`julianday(expira_en) <= julianday('now')`), or family exceeded 90-day absolute lifetime (`julianday('now') - julianday(familia_creado_en) >= 90.0`): returns `401` (`Token de refresco invalido o expirado.`).
       - If already revoked (`revocado_en IS NOT NULL`):
         - **Concurrent-retry grace window (I4):** If `(julianday('now') - julianday(revocado_en)) * 86400 < 10`, return `401` (`Token de refresco invalido o revocado.`) **without** revoking the family so a concurrent mobile retry does not log out the winning refresh's `refresh_token_2`.
         - If `(julianday('now') - julianday(revocado_en)) * 86400 >= 10`: **reuse detected** — revoke all tokens in the same `familia_id` for that user and return `401` (`Token de refresco invalido o revocado.`).
       - Otherwise: executes atomic `db.batch`:
         1. `UPDATE refresh_tokens SET revocado_en = datetime('now') WHERE id = ? AND revocado_en IS NULL`
         2. `INSERT INTO refresh_tokens (usuario_id, token_hash, familia_id, familia_creado_en, expira_en) SELECT ?, ?, ?, ?, MIN(datetime('now', '+30 days'), datetime(?, '+90 days')) WHERE changes() = 1` (passing `familia_creado_en` from the existing row so the 90-day cap stays in uniform SQLite `datetime()` format)
         - If the UPDATE changed `0` rows (lost concurrent race — I4), return `401` (`Token de refresco invalido o revocado.`) without issuing a second token and without revoking the winner's family.
       - Opportunistically purges stale refresh tokens (`DELETE FROM refresh_tokens WHERE usuario_id = ? AND julianday('now') - julianday(COALESCE(revocado_en, expira_en)) > 7`, M5; note: once a revoked token is purged after 7 days, replaying it returns `401` without triggering family revocation — accepted tradeoff).
       - Returns `200` `{ data: { access_token, refresh_token, expires_in: 900 } }`.
     - `POST /auth/logout`: validates `{ refresh_token }`. Marks token revoked if present and unrevoked (idempotent). Returns `200` `{ data: { ok: true } }`.
   - Authenticated routes (protected by default `requireAuth`):
     - `POST /auth/logout-all`: revokes all unrevoked refresh tokens for `authUser.id` (existing access tokens remain valid until `exp`, at most `900s` — I4). Returns `200` `{ data: { ok: true } }`.
     - `GET /auth/me`: returns `200` `{ data: { id, email, nombre, creado_en } }` (never returns `password_hash`).

4. **Deny-by-Default Auth Middleware (`src/middlewares/auth.middleware.ts`) & Middleware Order (`src/index.ts`) (I3, I5):**
   - Middleware registration order in `src/index.ts`:
     1. **Security Headers middleware** (outermost — guarantees headers on `200`, `204` CORS preflight, `404`, and `500` responses).
     2. **CORS middleware** (`ALLOWED_ORIGINS` allowlist — handles `OPTIONS` preflight with `204` before auth).
     3. **`requireAuth` on `*`** (deny-by-default — any future route is automatically protected).
   - Exact public `(method, normalizedPath)` allowlist (trailing slash stripped except `/`):
     - `GET /health`
     - `HEAD /health`
     - `POST /auth/register`
     - `POST /auth/login`
     - `POST /auth/refresh`
     - `POST /auth/logout`
   - `categorias` (`GET /categorias`) remains a global read-only catalog by design, accessible to any authenticated user (M7).
   - Missing, malformed, expired, missing-`exp`/`iat`, or tampered tokens return `401` `{ error: 'No autorizado.' }`.

5. **Per-User Data Isolation (IDOR Prevention across all Services & Routes) (B3, B4, I1):**
   - **Contract change (AGENTS Minimum Tier 2 — explicit):** On `POST`/`PUT`/`PATCH` of child resources (`gastos`, `ingresos`, `ahorros`, `presupuestos`), referencing a non-existent or foreign `periodo_id` now returns `404` `{ error: 'Periodo no encontrado.' }` (previously `400` `'Periodo o categoria invalida.'` via FK error), so foreign period existence is never leaked. Invalid `categoria_id` continues to return `400` `{ error: 'Periodo o categoria invalida.' }`.
   - `periodos.service.ts`:
     - `listPeriodos`, `getPeriodoById`, `createPeriodo`, `patchPeriodo`: all scoped by `usuario_id = ?`.
     - `getOrCreatePeriodoActual`: **all 4 SELECT queries** (`existing`, `lastPeriod`, concurrent-insert fallback, and `created` select) **AND the `INSERT INTO periodos`** MUST include `usuario_id` (B3).
   - `gastos.service.ts`, `ingresos.service.ts`, `ahorros.service.ts`, `presupuestos.service.ts`:
     - `list*`: `JOIN periodos p ON t.periodo_id = p.id WHERE p.usuario_id = ?`. When `?periodo_id=<foreign>` is passed, returns `200 { data: [] }` (I1).
     - `get*ById`: `JOIN periodos p ON t.periodo_id = p.id WHERE t.id = ? AND p.usuario_id = ?` → `404` with resource-specific message.
     - `create*` (including `presupuestos.createOrReplacePresupuesto`): verify target `periodo_id` belongs to `usuario_id` before insert → `404` (`Periodo no encontrado.`) if not owned.
     - `replaceGasto` (`PUT`) / `patch*` (`PATCH`): execute **one atomic `UPDATE`** checking record ownership AND (when `periodo_id` is supplied) target `periodo_id` ownership (`WHERE id = ? AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?) AND ? IN (SELECT id FROM periodos WHERE usuario_id = ?)`) so there is no check-then-write TOCTOU gap (I1). If `changes === 0`, disambiguate cleanly (if record exists for user, return `404` `'Periodo no encontrado.'`; else `404` resource-specific `'Gasto/Ingreso/Ahorro/Presupuesto no encontrado.'`).
     - `delete*`: `DELETE FROM <table_name> WHERE id = ? AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?)` → `404` with resource-specific message if `changes === 0`.
   - `resumen.service.ts` & `routes/transacciones.ts`:
     - `getResumenPeriodo(db, periodoId, usuarioId)`: verifies `periodos.id = ? AND periodos.usuario_id = ?` → `404` `'Periodo no encontrado.'`.
     - `getComparativaPeriodo(db, periodoId, usuarioId)`: verifies requested `periodoId` belongs to `usuarioId` AND scopes the `previousPeriod` lookup with `WHERE usuario_id = ? AND mes = ? AND anio = ?` (B3).
     - `getExportData(db, periodoId, usuarioId)`: verifies `periodoId` belongs to `usuarioId` → `404` `'Periodo no encontrado.'`.

6. **CORS Hardening & Security Headers (`src/index.ts`, `src/types/env.d.ts`, `.dev.vars.example`) (I5, M4):**
   - Parse `env.ALLOWED_ORIGINS` (comma-separated exact origins, trimmed, empty entries ignored).
   - When `ALLOWED_ORIGINS` is unset or empty, **all** browser `Origin` headers are denied (no `Access-Control-Allow-Origin`).
   - Requests without an `Origin` header (native mobile clients, server-to-server) proceed normally.
   - Requests with an `Origin` header receive `Access-Control-Allow-Origin: <origin>` and `Vary: Origin` **only** if `<origin>` is an exact match in `ALLOWED_ORIGINS`; otherwise no `Access-Control-Allow-Origin` header is emitted.
   - `credentials: false`, `allowHeaders: ['Content-Type', 'Authorization']` (removing `X-Requested-With` and `ngrok-skip-browser-warning` — note: breaks legacy ngrok browser-warning bypass in dev).
   - Security headers applied on **all** responses (including `204` preflight, `404`, and `500`):
     - `X-Content-Type-Options: nosniff`
     - `X-Frame-Options: DENY`
     - `Referrer-Policy: no-referrer`
   - `Cache-Control: no-store` applied on `/auth/*`, `/resumen/*`, and `/transacciones/exportar` responses (M4).
   - Update `src/types/env.d.ts`, add `.dev.vars.example`, and configure test bindings in `vitest.config.ts` (reserving `OWNER_EMAIL` exclusively for S5 tests — M6, and adding a separate un-migrated `migrationTestDB` D1 database for S7).

### Out of Scope
- Mobile app client changes (`finance-app` P1.2 & P1.3).
- Password reset / email delivery (tracked for future enhancement).
- Custom domain / Cloudflare Zone onboarding (native `[[ratelimits]]` covers `*.workers.dev` directly).
- Applying migrations or setting secrets on production (`misfinanzas-db` / `wrangler secret put`) — strictly human-executed per the rollout runbook in §3.

## 2. Acceptance Criteria

- **S1 — Auth Lifecycle & Rate Limiting (Register, Login, Me, Logout, Logout-All, 429):**
  - *Given* a clean migrated D1 database with `JWT_SECRET` (>= 32 chars),
  - *When* `POST /auth/register` is called with valid `{ email, password, nombre }`,
  - *Then* it returns `201` with `{ data: { usuario: { id, email, nombre, creado_en }, access_token, refresh_token, expires_in: 900 } }` (no `password_hash`), stores `pbkdf2_sha256$100000$...` in `usuarios`, and stores only SHA-256 `token_hash` in `refresh_tokens`.
  - *When* `POST /auth/register` is called again with the same email (any case, or concurrently via `Promise.all`), duplicate registration returns `409` `{ error: 'El email ya esta registrado.' }`.
  - *When* `POST /auth/login` is called with valid credentials, it returns `200` with tokens; with wrong password or unknown email, both return `401` `{ error: 'Credenciales invalidas.' }`.
  - *When* `GET /auth/me` is called with Bearer token, it returns `200` `{ data: { id, email, nombre, creado_en } }`.
  - *When* `POST /auth/logout` is called with `{ refresh_token }`, it returns `200` `{ data: { ok: true } }` and subsequent `POST /auth/refresh` returns `401`.
  - *When* `POST /auth/logout-all` is called with Bearer token, all active refresh tokens for that user are revoked (`401` on refresh; existing access tokens expire naturally within `<= 900s`).
  - *When* tested via `app.request(path, init, { ...env, AUTH_RATE_LIMITER: { limit: async () => ({ success: false }) } as unknown as RateLimit })` on `POST /auth/login`, `POST /auth/register`, and `POST /auth/refresh`, each returns `429` `{ error: 'Demasiadas solicitudes. Intenta nuevamente en un minuto.' }` with `Retry-After: 60`.

- **S2 — Refresh Token Rotation, Concurrency Grace Window, Absolute Lifetime & Reuse Detection (I4):**
  - *Given* a logged-in user with `refresh_token_1`,
  - *When* `POST /auth/refresh` is called with `refresh_token_1`, it returns `200` with a new `access_token` and `refresh_token_2`, and marks `refresh_token_1` revoked.
  - *When* two concurrent `POST /auth/refresh` requests are fired via `Promise.all` with the same valid token, **exactly one** returns `200` (with `refresh_token_2`) and the other returns `401`, **AND** `refresh_token_2` still succeeds on a subsequent `POST /auth/refresh` (10s grace window prevents accidental mobile-retry logout).
  - *When* an already-revoked token is backdated in D1 via `UPDATE refresh_tokens SET revocado_en = datetime('now', '-15 seconds')` (`>= 10s` old) and replayed to `POST /auth/refresh`, it returns `401` **AND** revokes the entire `familia_id` (so the active `refresh_token_2` also fails with `401`).
  - *When* a refresh token's `familia_creado_en` is backdated in D1 via `UPDATE refresh_tokens SET familia_creado_en = datetime('now', '-91 days')`, `POST /auth/refresh` returns `401` even if `expira_en` is in the future.

- **S3 — Deny-by-Default Route Protection (B4, I3, M1):**
  - *Given* every real protected route:
    - `GET /auth/me`, `POST /auth/logout-all`
    - `GET /categorias`
    - `GET /periodos`, `GET /periodos/actual`, `GET /periodos/1`, `POST /periodos`, `PATCH /periodos/1`
    - `GET /gastos`, `GET /gastos/`, `GET /gastos/1`, `POST /gastos`, `PUT /gastos/1`, `PATCH /gastos/1`, `DELETE /gastos/1`
    - `GET /ingresos`, `GET /ingresos/1`, `POST /ingresos`, `PATCH /ingresos/1`, `DELETE /ingresos/1`
    - `GET /ahorros`, `GET /ahorros/1`, `POST /ahorros`, `PATCH /ahorros/1`, `DELETE /ahorros/1`
    - `GET /presupuestos`, `POST /presupuestos`, `PATCH /presupuestos/1`, `DELETE /presupuestos/1`
    - `GET /resumen/1`, `GET /resumen/1/comparativa`
    - `GET /transacciones/exportar?periodo_id=1`
  - *When* called without `Authorization`, with a malformed header, with an expired JWT, with a JWT missing `exp`/`iat`, with wrong `iss`/`aud`, with a wrong secret, or with `alg: none`,
  - *Then* every single route returns `401` `{ error: 'No autorizado.' }`.
  - *When* `GET /health` or `HEAD /health` is called without `Authorization`, it returns `200`.

- **S4 — Strict Multi-User Isolation (Zero IDOR on Exact Route Matrix) (B3, B4, I1):**
  - *Given* User A and User B both registered and authenticated:
  - Both User A and User B can create `(mes: 5, anio: 2026)` with `201`.
  - User A creates a `periodo` (April & May), `gasto`, `ingreso`, `ahorro`, and `presupuesto` in May. User B creates only a May period.
  - *Then* User B receives `200 { data: [] }` on `GET /gastos?periodo_id=<A_may>`, `GET /ingresos?periodo_id=<A_may>`, `GET /ahorros?periodo_id=<A_may>`, and `GET /presupuestos?periodo_id=<A_may>`.
  - *And* User B receives `404` with the **resource-specific error message** (never `'Ruta no encontrada.'`) on every real cross-tenant mutation/read:
    - `GET /periodos/<A_may>`, `PATCH /periodos/<A_may>` → `404` `'Periodo no encontrado.'`
    - `POST /gastos`, `POST /ingresos`, `POST /ahorros`, `POST /presupuestos` with `periodo_id: <A_may>` → `404` `'Periodo no encontrado.'`
    - `GET /gastos/<A_g>`, `PUT /gastos/<A_g>`, `PATCH /gastos/<A_g>`, `DELETE /gastos/<A_g>` → `404` `'Gasto no encontrado.'`
    - `PUT /gastos/<B_g>` or `PATCH /gastos/<B_g>` trying to move User B's gasto to `periodo_id: <A_may>` → `404` `'Periodo no encontrado.'` (record remains in User B's period)
    - `GET /ingresos/<A_i>`, `PATCH /ingresos/<A_i>`, `DELETE /ingresos/<A_i>` → `404` `'Ingreso no encontrado.'`
    - `GET /ahorros/<A_a>`, `PATCH /ahorros/<A_a>`, `DELETE /ahorros/<A_a>` → `404` `'Ahorro no encontrado.'`
    - `PATCH /presupuestos/<A_p>`, `DELETE /presupuestos/<A_p>` → `404` `'Presupuesto no encontrado.'`
    - `GET /resumen/<A_may>`, `GET /resumen/<A_may>/comparativa`, `GET /transacciones/exportar?periodo_id=<A_may>` → `404` `'Periodo no encontrado.'`
  - *And* User B's `GET /resumen/<B_may>/comparativa` returns `periodo_anterior.id === 0` and zero totals (does NOT leak User A's April period — B3).
  - *And* User B's `GET /periodos/actual` rollover calculates `dinero_inicial` strictly from User B's own previous period (never User A's — B3).

- **S5 — Protected Production Backfill via `OWNER_EMAIL` + `OWNER_CLAIM_TOKEN` (B2):**
  - *Given* pre-existing legacy rows in `periodos` (`usuario_id IS NULL`) with child `gastos`/`ingresos`/`ahorros`/`presupuestos`, `env.OWNER_EMAIL = 'owner@example.com'`, and `env.OWNER_CLAIM_TOKEN = 'secret-claim-token'`:
  - *When* `other@example.com` registers and queries `GET /periodos`, it sees `[]` and legacy periods remain `usuario_id IS NULL`.
  - *When* someone attempts `POST /auth/register` with `owner@example.com` and missing or wrong `claim_token`, it returns `403` `{ error: 'Token de reclamacion invalido.' }` (checked before duplicate-email `409`) and neither creates the user nor claims any periods.
  - *When* `Owner@Example.com` registers with the valid `claim_token`, it returns `201`, atomically assigns all legacy `periodos WHERE usuario_id IS NULL` to that user, and `GET /periodos` + `GET /resumen/:id` return all legacy data intact.

- **S6 — CORS Allowlist, Preflight & Security Headers (I5, M4):**
  - *Given* `ALLOWED_ORIGINS = 'https://app.misfinanzas.com,http://localhost:8081'`:
  - `OPTIONS /gastos` with `Origin: https://app.misfinanzas.com` and `Access-Control-Request-Method: POST` → `204` with `Access-Control-Allow-Origin: https://app.misfinanzas.com`, `Vary: Origin`, security headers, and NO `401` and NO `Access-Control-Allow-Credentials: true`.
  - `OPTIONS /gastos` with `Origin: https://evil.example.com` → `204` without `Access-Control-Allow-Origin`, with security headers.
  - `GET /health` with `Origin: https://evil.example.com` → `200` without `Access-Control-Allow-Origin`.
  - `GET /health` with `ALLOWED_ORIGINS` unset/empty and `Origin: https://app.misfinanzas.com` → no `Access-Control-Allow-Origin`.
  - `GET /health` without `Origin` → `200` without wildcard credentialed header.
  - Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`) are present on `200`, `204` preflight, `404`, and `500` responses; `Cache-Control: no-store` is present on `/auth/*`, `/resumen/*`, and `/transacciones/exportar`.

- **S7 — Falsifiable Migration Survival Test & Seed Compatibility (B1):**
  - *Given* a dedicated un-migrated D1 database binding `migrationTestDB` configured in `vitest.config.ts` (NOT touched by `tests/helpers/setup.ts`),
  - *When* `tests/migration-survival.test.ts` applies `TEST_MIGRATIONS.slice(0, 2)` (`0000` + `0001`), inserts rows into `periodos`, `gastos`, `ingresos`, `ahorros`, and `presupuestos`, and then applies `TEST_MIGRATIONS.slice(2)` (`0002`),
  - *Then* every pre-existing row in all 5 tables survives with identical `id` and values (`periodos.usuario_id IS NULL`), `PRAGMA foreign_key_check` returns `0` rows, `sqlite_sequence` high-water marks are `>= MAX(id)`, deleting a `periodo` still cascades to child rows, normalized `sqlite_master` table and index definitions from `src/db/schema.sql` match the migrated schema, and `tests/seed-scripts.test.ts` passes.

- **S8 — Full Quality Gate Passes:**
  - *When* running `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build`,
  - *Then* all commands exit `0` with zero errors/warnings and zero high/critical SCA advisories.

## 3. Risks, Mitigations & Production Rollout Runbook

- **D1 migration `ON DELETE CASCADE` hazard (B1):** Solved by backup → rebuild → restore inside `0002` and proved falsifiably by S7 on a dedicated un-migrated `migrationTestDB` D1 binding.
- **Workers CPU budget & brute-force protection (I6):** PBKDF2-SHA256 at `100_000` iterations exceeds the Workers Free plan's 10ms CPU limit and can fail with error 1102. Amendment 2 (§5.2) covers running on Free and its accepted risk. Native `[[ratelimits]]` (`AUTH_RATE_LIMITER`) protects `/auth/login`, `/auth/register`, and `/auth/refresh` on `*.workers.dev` without requiring a custom zone, but its enforcement must be verified before production deploy (§5.3).
- **Ordered Production Rollout Runbook (I7, human-executed):**
  1. **(Ask First, per Amendment 1)** Rehearse `0002` on an isolated local D1 loaded with a production export, following §4.2. The owner check in §4.2 and every gate must pass before continuing.
  2. **(Ask First, per Amendment 2)** Stay on the Workers Free plan and pass the rate limiter check in §5.3 before continuing.
  3. Capture a D1 Time Travel bookmark on `misfinanzas-db` before touching production.
  4. Set production secrets via `wrangler secret put`: `JWT_SECRET` (>= 32 random chars), `OWNER_EMAIL`, `OWNER_CLAIM_TOKEN`, and `ALLOWED_ORIGINS` (if any web client is needed).
  5. Apply `0002` to `misfinanzas-db` (`npx wrangler d1 migrations apply misfinanzas-db --remote`) and immediately deploy `finance-api` **coordinated with `finance-app` P1.2** (the partial unique index `idx_periodos_legacy_mes_anio` protects the brief window between migration and deploy).
  6. Follow §5.4, starting its error tail before registering: the owner registers with `OWNER_EMAIL` + `OWNER_CLAIM_TOKEN` to claim all legacy periods; verify data in `GET /periodos` and `GET /resumen/:id`; run the login block; then delete `OWNER_CLAIM_TOKEN` and `OWNER_EMAIL` secrets (`wrangler secret delete`).
- **Rollback path (I7):**
  - Code rollback via `git revert` + redeploy is safe **only while the owner is the sole registered user** (the old unauthenticated Worker remains compatible with nullable `usuario_id`). Do not use it for error 1102 (§5.4).
  - **Once a second user has registered, NEVER roll back to the unauthenticated Worker** (it would expose all users' data and cross-leak `WHERE mes = ? AND anio = ?` periods); instead roll forward with a fix or take the Worker offline for maintenance.
  - Rolling back the schema itself requires restoring the D1 Time Travel bookmark (which drops all writes made after the bookmark).

## 4. Amendment 1 — Production Rollout Runbook (proposed `2026-12-17`, approved by human `2026-12-22`)

Changes only runbook step 1 in §3. Steps 2–6, the rollback path, the migration, and the application code are unchanged.

### 4.1 Findings (read-only pre-rollout review, `2026-12-17`)

- **No preview environment exists.** The preview `database_id` in `wrangler.toml` was not found in the owner's account (API code `7404`), so the original step 1 cannot run.
- **Preview Worker removed.** `finance-api-preview` ran pre-auth code bound to the **production** D1. Protecting only `finance-api` would have left it as an unauthenticated path to production data. It was deleted with human approval on `2026-12-17`. Do not redeploy `--env preview` until a separate preview database exists and the binding is verified.
- **Production is ready for `0002`.** `0000` and `0001` are recorded in `d1_migrations`, column order matches, and there are no orphan rows. Baseline: 8 `periodos`, 206 `gastos`, 20 `ingresos`, 1 `ahorros`, 0 `presupuestos`.
- **Money columns are `REAL` in production.** This affects `gastos.monto`, `ahorros.monto`, `presupuestos.monto_limite`, and `periodos.dinero_inicial`. The tables predate `0000`, and `CREATE TABLE IF NOT EXISTS` does not alter existing tables. No stored amount has decimals, so this does not block the rollout. `0002` rebuilds only `periodos` with `INTEGER`.

### 4.2 Local rehearsal (replaces step 1)

**Prerequisite (owner check, blocking):** confirm in the app that the initial amount of the period created on `2026-05-26` is correct. It was created close to the switch from decimal to integer amounts, so it may be stored in pesos instead of cents. If it is wrong, stop and correct it before rehearsing.

The export contains real financial data: keep it outside the repository and never commit or upload it. `wrangler d1 export` also prints download URLs that stay valid for one hour and need no login: do not share or save the output. Run the block in `bash` from the repository root. The outer parentheses run it in a subshell, so the `EXIT` trap deletes all exported data as soon as it ends, on success or failure.

```bash
(
set -euo pipefail
umask 077
export WRANGLER_SEND_METRICS=false
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
local_d1() { npx --no-install wrangler d1 "$@" --env local --local --persist-to "$work/state"; }
counts="SELECT (SELECT COUNT(*) FROM periodos) AS periodos, (SELECT COUNT(*) FROM gastos) AS gastos, (SELECT COUNT(*) FROM ingresos) AS ingresos, (SELECT COUNT(*) FROM ahorros) AS ahorros, (SELECT COUNT(*) FROM presupuestos) AS presupuestos, (SELECT TOTAL(monto) FROM gastos) AS total_gastos, (SELECT TOTAL(monto) FROM ingresos) AS total_ingresos, (SELECT TOTAL(monto) FROM ahorros) AS total_ahorros, (SELECT TOTAL(dinero_inicial) FROM periodos) AS total_inicial"
snapshot() { jq -ce '.[0].results[0]'; }
dump_rows() {
  local table columns
  for table in periodos gastos ingresos ahorros presupuestos; do
    columns="*"
    [ "$table" != periodos ] || columns="id, mes, anio, dinero_inicial, tipo_cambio_usd, creado_en"
    local_d1 execute misfinanzas-db-local --json --command "SELECT $columns FROM $table ORDER BY id" | jq -ce '.[0].results'
  done
}

# Ask First: these three commands read production.
npx --no-install wrangler d1 export misfinanzas-db --env="" --remote --no-data --output "$work/schema.sql"
npx --no-install wrangler d1 export misfinanzas-db --env="" --remote --no-schema --output "$work/data.sql"
npx --no-install wrangler d1 execute misfinanzas-db --env="" --remote --json --command "$counts" | snapshot > "$work/prod.json"

# Load the schema first, then the data.
local_d1 execute misfinanzas-db-local --file "$work/schema.sql"
local_d1 execute misfinanzas-db-local --file "$work/data.sql"

# Gate A: the local copy matches production.
local_d1 execute misfinanzas-db-local --json --command "$counts" | snapshot > "$work/before.json"
cmp "$work/prod.json" "$work/before.json"

# Gate B: 0002 is the only pending migration.
pending="$(local_d1 migrations list misfinanzas-db-local | grep -oE '[0-9]{4}_[a-z0-9_]+\.sql')"
[ "$pending" = "0002_add_auth_multiuser.sql" ]

dump_rows > "$work/rows-before.json"
local_d1 migrations apply misfinanzas-db-local

# Gate C: every pre-existing row and column is unchanged, no foreign key violations, no period claimed yet.
dump_rows > "$work/rows-after.json"
cmp "$work/rows-before.json" "$work/rows-after.json"
local_d1 execute misfinanzas-db-local --json --command "PRAGMA foreign_key_check" | jq -e '.[0].results == []'
local_d1 execute misfinanzas-db-local --json --command "SELECT COUNT(usuario_id) AS owned FROM periodos" | jq -e '.[0].results[0].owned == 0'
echo "Rehearsal: OK"
)
```

- **Pass:** the script prints `Rehearsal: OK`. Any other outcome stops the rollout.
- **Why Gates A and B are mandatory:** in a synthetic trial, a single-file import failed because child rows were loaded before `periodos` existed. `migrations apply` then succeeded on an **empty** database, which looks like a passing rehearsal.
- **Baseline drift:** production may change after this review. Compare against `prod.json`, not the counts in §4.1.

### 4.3 Follow-ups (out of scope)

- `0003`: convert the remaining `REAL` money columns to `INTEGER`. Separate Tier 3 spec.
- Decide whether to recreate the preview environment or remove `[env.preview]` and its documentation. Separate Tier 3 spec, because it touches `wrangler.toml`.

## 5. Amendment 2 — Rollout on the Workers Free Plan (proposed and approved by human `2026-12-22`)

Replaces runbook step 2 in §3, which required Workers Paid, adds a login check to step 6, and adds a warning about export URLs to §4.2. For error 1102 only, §5.4 replaces the code rollback in §3. The other steps, the migration, and the application code are unchanged.

### 5.1 Evidence (`2026-12-22`)

The owner will not pay for Workers Paid. With human approval, a temporary Worker with no database ran the password hashing and token signing code from `src/utils/crypto.ts` in the owner's account. It was deleted after the test.

| Check | Result |
| :--- | :--- |
| Register and login, 35 calls (25 of them back to back) | 35 returned `200`; no error 1102 |
| CPU time per register or login call | 14–42 ms (Free limit: 10 ms) |
| Rate limiter at 20 per 60 s, 45 calls in a row | **0 blocked** |

The test did not include Hono or the D1 queries that the real endpoints run. The check in §5.4 covers them after the deploy.

### 5.2 Decision and accepted risk

- **Stay on Workers Free.** Cloudflare [documents](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) some flexibility for Workers that infrequently exceed the CPU limit, and terminates those that do so consistently. Every call that hashes a password exceeds it, so register and login could start failing with error 1102.
- **Impact if that happens:** new logins fail. `/auth/refresh` does not hash passwords, so existing sessions should keep working. Registration hashes the password before writing to D1, so a failure while hashing leaves no partial user.
- **Do not lower the PBKDF2 iterations** to fit the limit. That weakens stored passwords and needs its own Tier 3 spec.
- **Fallback:** if the trigger in §5.4 is met, write a Tier 3 spec to migrate to Vercel Hobby with Turso. Deno Deploy is excluded because its [pricing page](https://deno.com/deploy/pricing) announces a shutdown in April 2027. Cloud Run is excluded because it requires a billing account, and paid accounts are charged for usage above the free tier.

### 5.3 Rate limiter check (replaces step 2)

`/auth/register` is public as soon as step 5 deploys, so this check must pass before step 3. Cloudflare describes the limiter as approximate and updates its counts in the background, so the 45-call test may have been too short.

1. **(Ask First)** Deploy a temporary Worker with no database and a secret request header. Give it a limiter with the production settings (20 per 60 s) and its own `namespace_id`. It only calls `limit()` with a fixed key and returns `200` or `429`.
2. Send about 3 requests per second for 3 minutes from one location, and count the `200` and `429` responses per minute.
3. Delete the Worker and confirm that it no longer exists.

- **Pass:** the second and the third minute each have at least 150 responses, all of them `200` or `429`, and at most 40 are `200`. Forty is twice the configured limit, to allow for approximate counting. If there are fewer responses or other errors, the run is invalid: fix the cause and repeat it.
- **Fail:** stop the rollout. Write a Tier 3 spec for another protection, such as a D1-backed limiter or closing registration after the owner registers.
- **In both cases:** the owner uses a long, unique password.

### 5.4 Register and login check after the deploy (part of step 6)

1. In a second terminal, run `npx --no-install wrangler tail finance-api --status error`. Error 1102 appears there as an exceeded CPU limit.
2. Register the owner (the registration in step 6) and verify the data in `GET /periodos` and `GET /resumen/:id`. If registration fails with error 1102, retry at least 1 minute later. A `409` on a retry means the account exists and the periods were claimed, because both are written in one atomic batch: log in, verify the data the same way, then continue with the login block. If registration fails for any other reason, or the data does not match, stop before the login block, keep the owner secrets, and find the cause.
3. Run this block in `bash`. It logs in 5 times, 1 minute apart, without closing the session in the app. It does not print or save the password or the tokens.

```bash
(
set -euo pipefail
read -rp "API URL: " api
read -rp "Email: " email
read -rsp "Password: " password; echo
for i in 1 2 3 4 5; do
  [ "$i" = 1 ] || sleep 60
  EMAIL="$email" PASSWORD="$password" jq -n '{email: env.EMAIL, password: env.PASSWORD}' |
    curl -sS --max-time 30 -o /dev/null -w "login $i: %{http_code}\n" --json @- "$api/auth/login" || true
done
)
```

- **Pass:** all 5 logins return `200`.
- **Any other result:** keep the owner secrets, find the cause, and repeat the whole block. Stop after 3 runs without a pass, or earlier if the fallback trigger is met.
- **Fallback trigger, now or later:** 3 register or login attempts in a row fail with error 1102, at least 1 minute apart, or 3 runs of the block end without a pass and each has a login that failed with error 1102. This ends the repeats and starts the migration spec in §5.2.
- **3 runs without a pass and no fallback trigger:** stop the rollout and fix forward, or take the Worker offline until a fix is ready. Then run this check again.
- **Owner secrets when the check stops without a pass:** if the owner is already registered, delete them as in step 6; otherwise keep them for the next registration attempt.
- **Until the migration is ready:** keep existing app sessions open. The data stays in D1, claimed or not, and can still be exported. For error 1102, do not use the code rollback in §3: the old Worker has no authentication, so it would expose the data again, and the P1.2 app needs the `/auth` endpoints.
