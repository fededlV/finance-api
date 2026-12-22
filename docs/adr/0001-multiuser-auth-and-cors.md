# ADR-0001: First-Party Multi-User Auth (PBKDF2 + JWT + Rotating Refresh Tokens) & Allowlist CORS

- **Status:** Accepted
- **Date:** `2026-12-11`
- **Spec:** [specs/api-auth-multiuser/spec.md](../../specs/api-auth-multiuser/spec.md)

## Context

`finance-api` currently runs in production on Cloudflare Workers + D1 (`*.workers.dev`) with zero authentication (`ADR-R7`) and a permissive CORS middleware that reflects any `Origin` with `credentials: true` (`src/index.ts:16-33`). Anyone who discovers the Worker URL can read, modify, or delete all financial records. Furthermore, the single-tenant schema (`UNIQUE(mes, anio)` on `periodos`) cannot isolate data across multiple users.

## Decision

1. **First-party multi-user auth on Cloudflare Workers + D1 (zero external IdP or new runtime dependencies):**
   - Passwords hashed with native Web Crypto `PBKDF2-SHA256` at `100_000` iterations (Cloudflare Workers' runtime maximum) + 16-byte random salt per user.
   - Stateless `HS256` JWT access tokens (15-minute TTL) signed with `env.JWT_SECRET` using built-in `hono/jwt` with explicit algorithm pinning (`alg: 'HS256'`) and mandatory `iss`/`aud`/`type`/`exp`/`iat` validation.
   - Stateful opaque refresh tokens (30-day sliding TTL, 90-day absolute family lifetime via `familia_creado_en`) stored in D1 `refresh_tokens` as SHA-256 hashes with atomic rotation, a 10-second concurrent-retry grace window, and `familia_id` reuse detection (`>= 10s` replay).
   - Brute-force protection on `POST /auth/{register,login,refresh}` via Cloudflare Workers native `[[ratelimits]]` binding (`AUTH_RATE_LIMITER`, works directly on `*.workers.dev` without requiring a custom zone).
2. **Period-anchored tenant isolation (`usuario_id` on `periodos`) with D1-safe migration:**
   - Because all domain tables (`gastos`, `ingresos`, `ahorros`, `presupuestos`) already reference `periodos(id) ON DELETE CASCADE`, anchoring ownership on `periodos.usuario_id` and replacing `UNIQUE(mes, anio)` with `UNIQUE(usuario_id, mes, anio)` isolates the entire data graph without duplicating `usuario_id` across 5 tables.
   - Because D1 runs migrations inside transactions (where `PRAGMA foreign_keys = OFF` is ignored), `0002` rebuilds `periodos` using a backup→rebuild→restore pattern for all 4 child tables, plus a partial unique index `WHERE usuario_id IS NULL` for the migration window.
   - Legacy production periods migrate with `usuario_id = NULL` and are claimed atomically only when registering with `env.OWNER_EMAIL` + constant-time `env.OWNER_CLAIM_TOKEN`.
3. **Outermost security headers → Explicit `ALLOWED_ORIGINS` CORS → Deny-by-default `requireAuth`:**
   - Remove `credentials: true`, arbitrary `Origin` reflection, and `ngrok-skip-browser-warning`. Only exact origins listed in `env.ALLOWED_ORIGINS` receive `Access-Control-Allow-Origin` (empty allowlist denies all browser origins). Native mobile clients (no `Origin` header) authenticate via `Authorization: Bearer <token>`.

## Consequences

- **Positive:**
  - Zero third-party auth vendor lock-in, zero added npm supply-chain surface, and sub-millisecond JWT verification at the Cloudflare edge.
  - Native rate limiting on `*.workers.dev`, immediate refresh-token revocation on logout/logout-all/theft, 10-second mobile retry resilience, and 90-day absolute session expiration.
  - Non-destructive migration path for existing production data with protected owner backfill.
- **Negative / Tradeoffs:**
  - `PBKDF2-SHA256` at `100_000` iterations exceeds the Workers Free plan's 10ms CPU limit and can fail with 1102 (see Amendment 2 in `specs/api-auth-multiuser/spec.md` §5 for running on Free) and is weaker than Argon2id on offline GPU cracking (mitigated by 16-byte salts, native `[[ratelimits]]` on `/auth/*` once its enforcement passes the check in §5.3 of that spec, and future upgradeability via the stored `pbkdf2_sha256$100000$...` algorithm prefix).
  - `POST /auth/logout-all` revokes refresh tokens immediately, but already-issued stateless access tokens remain valid until their `exp` (up to `900s` / 15 minutes).
  - Returning `409 'El email ya esta registrado.'` on `POST /auth/register` discloses whether an email is registered (accepted UX tradeoff for a personal finance app; login remains anti-enumeration with generic `401` + dummy PBKDF2 work).
  - Opportunistic cleanup purges expired/revoked refresh tokens after 7 days; replaying a purged token returns `401` without triggering family revocation (accepted tradeoff).
  - Breaking change for unauthenticated clients: production deployment must be coordinated with `finance-app` P1.2, and code rollback via `git revert` is only safe while the owner is the sole user.
  - Password reset via email is deferred until an email provider is introduced.
