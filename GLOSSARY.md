# Project Glossary (`GLOSSARY.md`)

> Ubiquitous language for this project and the **AI-Workflow** multi-agent SDLC.

## Workflow Terms (AI-Workflow)

- **Tier 1 (Fast Track):** Contained, low-risk change (`<= 100` lines, zero `## High-Risk Surfaces` touched) verified locally via tests and lint.
- **Tier 2 (Feature):** Multi-step behavior change requiring an approved spec, TDD implementation, and flagship same-family verification.
- **Tier 3 (Critical):** Change touching any path or domain listed in `AGENTS.md` (`## High-Risk Surfaces`), requiring cross-vendor Spec-Challenge before human approval and mandatory cross-vendor adversarial review.
- **High-Risk Surfaces:** The explicit list of critical paths and domains in `AGENTS.md` that deterministically elevate a change to Tier 3.
- **Asymmetric Model Ladder:** Pairing cost-efficient builder models with higher-capability read-only verifier models in Tier 2/3.
- **`adversarial-verifier`:** Read-only verification subagent with write and shell tools disabled; audits diffs and parent-supplied verification outputs against `spec.md`.
- **`ai-delegate`:** Symmetric CLI delegation bridge wrapping `claude` (`--resume`) and `agy` (`--conversation`) with role-scoped permissions, sibling worktrees, and `handoff.md` session persistence.
- **Prompt Retro:** Metric-driven evolution of `~/.config/ai-workflow/prompts/` bounded strictly to `prompts/**` with automatic 2-strike rollback.

## Domain Terms

Code identifiers are in Spanish; the English gloss is given for clarity.

- **Usuario (`usuarios`, user):** Registered account identified by unique case-insensitive `email`, PBKDF2-SHA256 `password_hash`, and `nombre`. Owns its `periodos` (`ON DELETE CASCADE`).
- **Refresh Token & Token Family (`refresh_tokens`, `familia_id`):** Opaque 32-byte session token stored in D1 as a SHA-256 hex digest with atomic rotation (30-day sliding TTL, 90-day absolute family cap, 10-second concurrent-retry grace window, and family revocation on replay `>= 10s`).
- **`OWNER_EMAIL` & `OWNER_CLAIM_TOKEN`:** Temporary one-time Worker secrets used during initial production rollout so the owner's registration atomically claims legacy `periodos WHERE usuario_id IS NULL` (`403` on missing/invalid claim token).
- **`ALLOWED_ORIGINS`:** Comma-separated exact-origin CORS allowlist (empty denies all browser origins; native mobile clients without `Origin` authenticate via Bearer JWT).
- **Período (`periodos`, period):** A calendar month (`mes` 1–12, `anio`) scoped to a `usuario_id` that owns all financial records. Unique per `(usuario_id, mes, anio)` (plus a partial unique index for legacy `usuario_id IS NULL` rows).
- **Período actual (current period):** The period for the current **UTC** month, auto-created by `GET /periodos/actual`.
- **Dinero inicial (`dinero_inicial`, opening balance):** Money available at the start of a period, in cents.
- **Tipo de cambio USD (`tipo_cambio_usd`, USD exchange rate):** Optional reference ARS/USD rate for the period. Informational only; not used in calculations.
- **Categoría (`categorias`, category):** Classification for expenses and budgets, with `nombre`, `icono` (icon name) and `color` (hex). Eight predefined ones are seeded by the initial migration.
- **Gasto (`gastos`, expense):** Money out, tied to one period and one category. Amount in ARS cents.
- **Ingreso (`ingresos`, income):** Money in during a period, on top of the opening balance. Amount in ARS cents.
- **Ahorro (`ahorros`, saving):** Money set aside in a period, in `ARS` or `USD` (`moneda`), with optional `origen` (source/destination). Only ARS savings reduce the available balance.
- **Presupuesto (`presupuestos`, budget):** Spending limit (`monto_limite`) for one category in one period. Only one per category and period: creating a duplicate returns `409`; limits are changed via `PATCH`.
- **Monto (amount):** Integer number of **cents** (`value * 100`). Never a float.
- **Total ingresado (total income):** `dinero_inicial + SUM(ingresos)`.
- **Saldo disponible (available balance):** `total_ingresado - SUM(gastos) - SUM(ahorros ARS)`.
- **Porcentaje de ahorro (savings rate):** `SUM(ahorros ARS) / total_ingresado * 100`, rounded to 2 decimals.
- **Estado de presupuesto (budget status):** Per budgeted category: `limite`, `gastado` and `porcentaje_usado`.
- **Resumen (period summary):** Consolidated report for one period (`GET /resumen/:periodo_id`); returned without the `{ data }` envelope.
- **Comparativa (month-over-month comparison):** Spending and ARS-savings variation versus the previous calendar month (`GET /resumen/:periodo_id/comparativa`).
- **Exportar transacciones (export):** XLSX workbook with `Gastos`, `Ingresos` and `Ahorros` sheets for one period (`GET /transacciones/exportar?periodo_id=`).
- **`AppError`:** Domain error carrying an HTTP status and optional `details`; serialized as `{ error, details? }`.
