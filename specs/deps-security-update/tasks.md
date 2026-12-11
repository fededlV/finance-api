# Tasks: Dependency Security Update (`finance-api`)

- **Spec:** `specs/deps-security-update/spec.md`
- **Risk Tier:** Tier 2
- **Branch:** `chore/deps-security-update` (from `main`, after human `Status: Approved`)

## Task 1 — Add Workers-native OOXML `.xlsx` writer & export tests
- **Scope:**
  - Add `fflate` (`^0.8.4`) and remove `xlsx` from `package.json` / `package-lock.json`.
  - Create `src/utils/xlsx.ts` (minimal OOXML workbook builder using `fflate.zipSync`, XML escaping, control-char sanitization).
  - Update `src/routes/transacciones.ts` to build the 3-sheet workbook via `src/utils/xlsx.ts`.
  - Add `tests/transacciones-export.test.ts` covering S2 & S3.
- **Verification:** `make fmt && make lint && make test`
- **Commit:** `refactor(export): replace xlsx with fflate OOXML builder` (`<= 400` lines)

## Task 2 — Upgrade `hono` (4.x) / `zod` and clear SCA baseline
- **Scope:**
  - Bump `hono` to `^4.13.24` (and `zod` to `^4.6.7`) in `package.json` and update `package-lock.json`.
  - Clear `.github/sca-baseline.json` to `"advisories": []` (`updatedAt: "2026-12-11"`).
  - Update `AGENTS.md` note if it still mentions `xlsx`.
- **Verification:** `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build`
- **Commit:** `chore(deps): upgrade hono 4.x and clear SCA baseline` (`<= 400` lines)

## Task 3 — Independent Read-Only Verification & Handoff
- **Scope:**
  - Run full parent verification (`make fmt`, `make lint`, `make test`, `make scan`, `make build`, `npm audit --omit=dev --audit-level=high`).
  - Run read-only review (`adversarial-verifier` / `jd-judge-*`) on the diff + evidence.
  - Record evidence in `specs/deps-security-update/handoff.md`.
- **Verification:** Clean review + all gates exit `0`.
