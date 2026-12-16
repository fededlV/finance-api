# Tasks: `env-local-d1-isolation` (`finance-api`)

- **Spec:** [spec.md](./spec.md)
- **Risk Tier:** Tier 3 (Critical — all slices inherit Tier 3 governance and mandatory cross-vendor post-build review)

## Task Slices

### T0 — Cross-Vendor Spec-Challenge (before human approval)
- **Scope:** `ai-delegate gemini --prompt-id architect/spec-challenge --spec env-local-d1-isolation --task T0 --tier 3`; fold findings into `spec.md` / `tasks.md` and record the disposition in `handoff.md`.
- **Gate:** Human sets `Status: Approved` in `spec.md`. Nothing below starts before that.
- **Amendment 1 (`2026-12-16`):** re-approved by human on `2026-12-16`; the remaining T1/T3 work and the T4 re-review may proceed.

### T1 — Static Guard + Self-Tests (Red first)
- **Scope:**
  - Create `scripts/check-wrangler-db-isolation.sh` (`100755`) per spec §1.2.
  - Create `scripts/test-wrangler-db-isolation.sh` (`100755`) per spec §1.3 / S3.
  - Wire the guard into `Makefile` `lint` and the self-tests into `Makefile` `test`.
- **Red evidence:** with `wrangler.toml` still on `main`, `make lint` exits non-zero on the guard (env.local equals production; no ID printed).
- **Verification:** `./scripts/test-wrangler-db-isolation.sh` (all synthetic-fixture cases pass; it never reads the real `wrangler.toml`); `bash -n` on both scripts.
- **Amendment 1:** stdin input to `awk`, lowercase normalization, and the added S3 cases (write the tests first; the letter-case and `=` file name cases must fail before the guard changes).
- **Size:** ~280 authored lines (255 built before Amendment 1).

### T2 — Sentinel `database_id` for `[env.local]` (Green)
- **Scope:** Replace the `env.local` `database_id` with the sentinel and add the comment (spec §1.1).
- **Verification:** S1 (`git diff main -- wrangler.toml`), S2 (scratch `--persist-to` apply + query), `make lint` → includes `wrangler.toml D1 isolation: OK`.
- **Size:** ~3 lines.

### T3 — Documentation Sync
- **Scope:** `SETUP.md`, `README.md`, `QUICKSTART.md`, `AGENTS.md`, `.github/copilot-instructions.md`, and [ADR-0002](../../docs/adr/0002-env-local-d1-sentinel.md) per spec §1.4.
- **Verification:** S5a, S5b, S5c; full gate (S4): `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build`.
- **Size:** ~60 lines.

### T4 — Cross-Vendor Adversarial Diff Review
- **Scope:** Parent runs the S4 gate and supplies the raw outputs of S1, S2, S4, S5a–S5c, and `git ls-files -s` (both scripts `100755`) + `git diff main..HEAD` to `ai-delegate gemini --prompt-id reviewer/adversarial-diff-review --spec env-local-d1-isolation --task T4 --tier 3`. Fix Critical/High findings and re-verify.
- **Optional (Ask First):** S6 remote fail-closed check, human-approved.
