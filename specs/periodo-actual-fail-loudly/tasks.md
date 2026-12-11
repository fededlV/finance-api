# Tasks: Periodo Actual & Resumen Fail Loudly (`finance-api`)

- **Spec:** `specs/periodo-actual-fail-loudly/spec.md`
- **Risk Tier:** Tier 2
- **Branch:** `fix/periodo-actual-fail-loudly` (from `main`, after human `Status: Approved`)

## Task 1 — Red/Green: Remove fake `id: 0` & zeroed fallbacks in routes + add failure tests
- **Scope:**
  - Add failing tests (Red) covering S1, S2, S3 in `tests/resumen.test.ts` and `tests/health-and-errors.test.ts` (including mocked failing/missing `financeDB` binding via `app.request`).
  - Update `src/routes/periodos.ts` (`GET /periodos/actual`) to guard `!c.env.financeDB` with `503 AppError` and remove `fallbackPeriodo` + `try/catch`.
  - Update `src/routes/resumen.ts` (`GET /resumen/:periodo_id`) to remove `fallbackResumen` + `try/catch` so `404` and `500` propagate through `errorHandler`.
- **Verification:** `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build`
- **Commit:** `fix(routes): fail loudly in periodos/actual and resumen instead of returning fake fallbacks` (`<= 400` lines)

## Task 2 — Independent Read-Only Verification & Handoff
- **Scope:**
  - Run full parent verification (`make fmt`, `make lint`, `make test`, `make scan`, `WRANGLER_SEND_METRICS=false make build`).
  - Run read-only review (`jd-judge-a`) on the diff + verification evidence.
  - Record evidence in `specs/periodo-actual-fail-loudly/handoff.md`.
- **Verification:** Clean review + all gates exit `0`.
