# Tasks: `safe-seed-scripts` (`finance-api`)

- **Spec:** [spec.md](./spec.md)
- **Risk Tier:** Tier 3 (Critical — all slices inherit Tier 3 governance and mandatory cross-vendor post-build review)

## Task Slices

### T1 — Guarded Seed Wrapper & Hardened SQL Files
- **Scope:**
  - Create `scripts/seed-d1.sh` (`chmod +x`, committed as `100755`) implementing strict allowlist parsing, repo-root resolution, `unset CLOUDFLARE_ENV`, `--config wrangler.toml`, preview-vs-prod `database_id` pre-check (never printing IDs), `--env local|preview`, `--mode seed|reset|minimal`, `--i-know-this-wipes-preview`, and `--dry-run`.
  - Update `src/db/seed.sql` (remove `--remote` prod instructions, add semicolon-free `LOCAL / PREVIEW ONLY` banner, include `DELETE FROM ingresos;` and `'ingresos'` in `sqlite_sequence` reset).
  - Update `seed.sql` (add semicolon-free `LOCAL / PREVIEW ONLY` header comment).
- **Verification:** `bash -n scripts/seed-d1.sh && test -x scripts/seed-d1.sh`

### T2 — Automated Seed SQL & CLI Guard Tests + CI Wiring
- **Scope:**
  - **Step 0 (B2):** Verify whether miniflare local D1 accepts `PRAGMA foreign_keys = ON;` in `D1Database.batch()`.
  - Update `vitest.config.ts` and `tests/env.d.ts` to inject `TEST_SEED_SQL` (`src/db/seed.sql`) and `TEST_MINIMAL_SEED_SQL` (`seed.sql`) into `miniflare.bindings`.
  - Create `tests/seed-scripts.test.ts` verifying clean execution against migrated D1, falsifiable `ingresos` + `sqlite_sequence` reset (B3), preserved `categorias`, expected row counts, and idempotent `seed.sql`.
  - Create `scripts/test-seed-d1.sh` (`chmod +x`, `100755`) testing all S1, S2, and S3 CLI guard & dry-run assertions (including `CLOUDFLARE_ENV=production` immunity and `database_id` collision refusal).
  - Wire `./scripts/test-seed-d1.sh` into `Makefile` `test` target so CI runs it automatically.
- **Verification:** `make test` (runs Vitest + `./scripts/test-seed-d1.sh`)

### T3a — Documentation Sync: Seed, Migrations & Governance Docs (`<= 400` lines)
- **Scope:**
  - Update `SETUP.md`, `QUICKSTART.md`, `.github/copilot-instructions.md`, `AGENTS.md`, and `docs/reverse-spec-report.md` to fix seed/migration commands, column types, tooling commands, and mark resolved reverse-spec rows.
- **Verification:** S4 grep checks + `make fmt && make lint`

### T3b — Documentation Sync: API & Domain Behavior Docs (`<= 400` lines)
- **Scope:**
  - Update `README.md` and `Funcionalidad.md` to fix seed/migration commands, add `scripts/` to project tree, fix budget `409` behavior, balance formula with `ingresos`, missing endpoints (`/ingresos`, `/transacciones/exportar`, `GET/PATCH /periodos/:id`, `PATCH/DELETE /presupuestos/:id`), and UTC timezone note.
- **Verification:** S4 grep checks + `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build`

### T4 — Cross-Vendor Adversarial Diff Review
- **Scope:**
  - Run read-only cross-vendor diff audit (`ai-delegate claude --prompt-id reviewer/adversarial-diff-review`) against the full diff + parent verification evidence.
  - Remediate any Critical/High findings and re-verify.
