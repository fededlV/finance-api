# Handoff: `api-auth-multiuser` (`finance-api`)

- **Current Phase:** Completed & Cross-Vendor Verified (`2026-12-11`)
- **Risk Tier:** Tier 3 (Critical)
- **Author Vendor:** Antigravity / Gemini
- **Reviewer:** Claude Code (`architect/spec-challenge` + `reviewer/adversarial-diff-review`)
- **Rollout:** Complete on `2026-12-26` (steps 3–6 in [Production Rollout Record](#production-rollout-record-2026-12-26)). Runbook Amendment 1 (`spec.md` §4) proposed on `2026-12-17` and approved by human on `2026-12-22`. Step 1 passed on `2026-12-22`: the owner confirmed the initial amount, and the local rehearsal of `0002` printed `Rehearsal: OK`. Amendment 2 (`spec.md` §5, Workers Free plan) proposed and approved by human on `2026-12-22`. Step 2 passed on `2026-12-22`: the rate limiter check (§5.3) sent 540 requests in 3 minutes from one location and got 36 `200`, 143 `429` and one `404` in minute 1 (not scored), 21 `200` and 159 `429` in minute 2, and 20 `200` and 160 `429` in minute 3. The temporary Worker was deleted and its removal confirmed. The human also approved a clarification of §5.4 item 2 on `2026-12-22`. The `finance-api-preview` Worker was deleted on `2026-12-17` with human approval.

## Context & Decisions
- **P1 Phasing:** P1.1 (`finance-api` multi-user auth + CORS) → P1.2 (`finance-app` auth client + `expo-secure-store` + untrack `.env.*`) → P1.3 (`finance-app` biometric lock + privacy mode).
- **Auth Model:** First-party multi-user in D1 (`usuarios`, `refresh_tokens`, `periodos.usuario_id`), PBKDF2-SHA256 (`100_000` iterations, Web Crypto API), `HS256` JWT access tokens (15m TTL via `hono/jwt`), opaque SHA-256-hashed rotating refresh tokens (30d sliding / 90d absolute family lifetime, 10s concurrent-retry grace window) with family reuse detection, and Cloudflare Workers native `[[ratelimits]]` (`AUTH_RATE_LIMITER`) on `/auth/{register,login,refresh}`.
- **Production Backfill:** `periodos.usuario_id` nullable on migration (using D1-safe backup→rebuild→restore); registering with `env.OWNER_EMAIL` + constant-time `env.OWNER_CLAIM_TOKEN` (checked before `409`) atomically claims `WHERE usuario_id IS NULL` periods.
- **CORS & Headers:** Outermost security headers middleware → `ALLOWED_ORIGINS` allowlist CORS (`credentials: false`) → deny-by-default `app.use('*', requireAuth)` with exact public allowlist (`GET`/`HEAD /health`, `POST /auth/{register,login,refresh,logout}`).

## T0 Spec-Challenge Findings Disposition

### Round 1 (Verdict: NOT READY)
- **B1–B4, I1, I3, I5, I7, M1–M8:** All verified fixed in Round 2.

### Round 2 (Verdict: NOT READY — 2 Blocking, 3 Important, 7 Minor)
- **Blocking #1 (I6 — WAF rate limiting unavailable on `*.workers.dev`):** Fixed — adopted Cloudflare Workers native `[[ratelimits]]` binding (`AUTH_RATE_LIMITER`) in `wrangler.toml` (default, preview, local) on `POST /auth/{login,register,refresh}` with `429` + `Retry-After: 60` + automated test in S1.
- **Blocking #2 (I2 — T1/T2 exceeding 400 lines):** Fixed — split into `T1a`, `T1b`, `T2a`, `T2b` (each `<= 400` lines and `make test` green).
- **Important #3 (I4 — concurrent refresh race killing winner's family):** Fixed — added 10-second grace window on `revocado_en` (`< 10s` returns `401` without revoking family; `>= 10s` revokes entire family) + explicit S2 assertions verifying `refresh_token_2` survives concurrent race.
- **Important #4 (S7 isolated un-migrated D1 DB):** Fixed — added dedicated `migrationTestDB` binding in `vitest.config.ts` untouched by `setup.ts` so `tests/migration-survival.test.ts` runs `0000`+`0001` → insert rows → apply `0002`.
- **Important #5 (Rollback unsafe once a 2nd user registers):** Fixed — explicitly restricted code rollback to single-owner-only window; roll forward or maintenance mode afterward.
- **Minor #6–#12:** All folded in (`getOrCreatePeriodoActual` `INSERT` includes `usuario_id`; `claim_token` `403` checked before duplicate `409` + `UNIQUE`→`409`; `HEAD /health` allowlisted; `AGENTS.md` Invariant #2 update in T5; `wrangler d1 export --remote` marked Ask First human-executed in Runbook step 1; 7d cleanup replay tradeoff & `sqlite_sequence` note documented).

### Round 3 (Verdict: NOT READY — 1 Blocking, 1 Important, 2 Minor)
- **R3-B1 (`AUTH_RATE_LIMITER` in local Vitest):** Identified local test 429 risk and specified `app.request` mock override for S1 `429` tests.
- **R3-I1 (Mixed ISO-8601 vs `datetime('now')` timestamp formats):** Standardized all `refresh_tokens` timestamps on SQLite `datetime()` UTC (`YYYY-MM-DD HH:MM:SS`) with `julianday()` SQL comparisons.
- **Minor (S2 backdating & S7 `schema.sql` parity):** Specified D1 `UPDATE` backdating for `>= 10s` / `> 90d` tests in S2 and normalized `sqlite_master` parity comparison in S7.

### Round 4 & Round 5 (Final Verdict: **READY FOR APPROVAL** — 0 Blocking, 0 Important)
- **R4-B1 (Wrangler 4 non-inherited `ratelimits` warning):** Added `[[env.local.ratelimits]]` with `simple = { limit = 100000, period = 60 }` (verified by Claude against Wrangler 4.83.0 `--dry-run`: zero warnings, zero spurious test `429`s), keeping optional fallback when undefined.
- **R4 Minor:** Computed `expira_en` via SQL `MIN(datetime('now', '+30 days'), datetime(familia_creado_en, '+90 days'))`, specified `julianday()` 7-day cleanup, and aligned `as unknown as RateLimit` cast in `spec.md` and `tasks.md`.

## Verification Evidence
- Cross-vendor Spec-Challenge (`T0-R5`, `claude`) → **READY FOR APPROVAL** (0 Blocking, 0 Important; Wrangler 4.83.0 `--dry-run` verified zero warnings with `[[env.local.ratelimits]]`).
- Human `Status: Approved` obtained (`2026-12-11`).
- `make fmt` → PASS (`oxfmt --check`, 53 files)
- `make lint` → PASS (`oxlint` 0 warnings/0 errors + `tsc --noEmit`)
- `make test` → PASS (Vitest 13 files / 40 tests + `./scripts/test-seed-d1.sh` all guard tests passed)
- `make scan` → PASS (`total_high_critical: 0`, `baseline_count: 0`, `unlisted: []`, `expired: []`)
- `WRANGLER_SEND_METRICS=false make build` → PASS (`Total Upload: 942.69 KiB / gzip: 158.35 KiB`, `env.financeDB`, `env.AUTH_RATE_LIMITER (20 requests/60s)`, 0 warnings)
- Cross-vendor Adversarial Diff Review (`T5`, `claude`, `reviewer/adversarial-diff-review@v2`) → **S1–S8 PASS, 0 Critical/High defects, 0 IDOR paths**.
  - Remediated both doc findings (`GLOSSARY.md` synced with `(usuario_id, mes, anio)` and auth terms; `handoff.md` status/T5 updated) plus non-blocking polish (distinct `namespace_id` `1001`/`1002`/`1003` per env in `wrangler.toml`, strengthened S5 assertions in `tests/auth.test.ts`).
  - Commit hygiene verified (`<= 400` authored changed lines per implementation slice):
    - `ccbcd4b` T1a migration + S7 test: `+265 / -8`
    - `7721dd0` T1b types + crypto: `+361`
    - `7a1df4c` T2a auth schemas + service: `+312`
    - `1de950a` T2a `/auth` routes + rate limit + S1/S2/S5 tests: `+358 / -1`
    - `65c00f3` T2b `requireAuth` + S3 tests: `+323 / -28`
    - `df92dcf` T3a `periodos` + `resumen` + `exportar` isolation: `+177 / -40`
    - `ca18539` T3b `gastos` + `ingresos` isolation: `+361 / -62`
    - `f65695d` T3c `ahorros` + `presupuestos` isolation: `+304 / -51`
    - `7cd2290` T4 CORS allowlist + security headers: `+161 / -11`
    - `44bf226` T5 docs sync: `+31 / -10`
  - Pre-existing `[env.local]` `database_id` equals production in `wrangler.toml` (already tracked as separate Tier 3 follow-up from P0.6 `safe-seed-scripts`).

## Production Rollout Record (`2026-12-26`)

Times are UTC. The human approved each production change before it ran.

| Step | Result |
| :--- | :--- |
| 3. Bookmark | Captured at `21:58` and again at `22:51:40`, right before the migration: `000000ed-00000000-0000514d-c5b810b1cb7ee7f57a7170002b7da992`. |
| 4. Secrets | The owner set `JWT_SECRET`, `OWNER_CLAIM_TOKEN`, and `OWNER_EMAIL`. `ALLOWED_ORIGINS` was not set, so browser origins are denied. |
| 5. Migration | `0002` applied. Row counts and amount totals matched before and after, `PRAGMA foreign_key_check` returned no rows, and no period was claimed yet. |
| 5. Deploy | `finance-api` deployed from `main` (`46ce15a`), version `2b801f64-c1f5-4299-882b-d2d3b2f5bc21`. `/health` returned `200`; `/periodos`, `/gastos`, `/resumen/1`, `/categorias`, and `/exportar` returned `401` without a token. |
| 6. Registration | The owner registered in the app and confirmed that the periods appear. The database had 1 user, who owned all 8 periods, with 206 `gastos`, 20 `ingresos`, and 1 `ahorros`. The owner did not separately report the `GET /resumen/:id` check. |
| 6. Login check (§5.4) | Pass: the owner reported `200` for all 5 logins. |
| 6. Cleanup | `OWNER_CLAIM_TOKEN` and `OWNER_EMAIL` deleted. Only `JWT_SECRET` remains. `/health` returned `200` and `/periodos` returned `401` afterwards. |

- **Restoring the bookmark** drops every later write, including the owner account.
- **Still in force:** the fallback trigger in §5.4 and the code rollback limits in §3.
- **Open follow-ups:** §4.3 (`REAL` money columns and the preview environment).

## Delegation Sessions

| Task | Agent | Model | Session ID | Worktree | Date |
| :--- | :--- | :--- | :--- | :--- | :--- |
| T0 (R1) | claude | default | spec-challenge (task-67) | - | 2026-12-11 |
| T0 (R2) | claude | default | spec-challenge (task-91) | - | 2026-12-11 |
| T0-R3 | claude | - | e7c5bf85-d71c-4361-a310-d466f945414c | - | 2026-12-11 |
| T0-R4 | claude | - | 3122f6e5-c5e2-4220-a512-60dd2842f0bd | - | 2026-12-11 |
| T0-R5 | claude | - | 66a6b4ec-a2c1-4aba-a34c-de6da55ef137 | - | 2026-12-11 |
| T5 | claude | - | 15313136-ca94-4464-9307-a8db84ff2c10 | - | 2026-12-11 |

## Prompt Versions

| Task | Prompt ID | Version | Notes |
| :--- | :--- | :--- | :--- |
| T0 (R1) | architect/spec-challenge | - | Caught B1–B4, I1–I7, M1–M8 |
| T0 (R2) | architect/spec-challenge | - | Verified B1–B4/I1/I3/I5/I7/M1–M8; caught `*.workers.dev` rate-limit, T1/T2 split, 10s refresh grace, S7 DB, rollback |
| T0-R3 | architect/spec-challenge | v1 | Caught R3-B1 (`env.local` 429 in tests) and R3-I1 (`julianday()` timestamps) |
| T0-R4 | architect/spec-challenge | v1 | Caught R4-B1 (Wrangler non-inherited `ratelimits` warning) + 4 minor SQL/mock items |
| T0-R5 | architect/spec-challenge | v1 | **READY FOR APPROVAL** (0 Blocking, 0 Important; Wrangler 4.83.0 `--dry-run` verified) |
| T5 | reviewer/adversarial-diff-review | v2 | S1–S8 PASS, 0 Critical/High defects, 0 IDOR; fixed GLOSSARY, handoff, preview rate-limit namespace, and S5 assertions |
