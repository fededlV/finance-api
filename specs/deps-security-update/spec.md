# Spec: Dependency Security Update (`finance-api`)

- **Change:** `deps-security-update` (P0.4)
- **Status:** Approved
- **Risk Tier:** Tier 2 (Feature — touches `src/routes/transacciones.ts` XLSX export and `package.json` dependencies; zero Tier 3 High-Risk Surfaces)
- **Date:** `2026-12-11`

## 1. Goal & Scope

Eliminate all pre-existing production high/critical npm audit advisories in `finance-api` (`3` unique high GHSAs tracked in `.github/sca-baseline.json` expiring `2027-01-31`) so `npm audit --omit=dev --audit-level=high` reports **0** high/critical vulnerabilities and `.github/sca-baseline.json` is cleared to an empty `advisories: []` array.

### In Scope
1. **Upgrade `hono` within `4.x` (`^4.13.24`):**
   - Resolves `GHSA-88fw-hqm2-52qc` (and all other `<=4.13.15` advisories) without a breaking major jump to `hono@5`.
   - Keep `zod` at `^4.6.6` (already installed at `4.6.6`, patched against `GHSA-mrhx-c7xc-m3w5`; optionally bump to `^4.6.7`).
2. **Replace `xlsx` (`0.18.5`) with a zero-advisory Cloudflare Workers-native `.xlsx` writer:**
   - Remove `xlsx` from `package.json` (`GHSA-4r6h-8v6p-xvw6`, `GHSA-5pgg-2g8v-p4x9` — no npm fix).
   - Add `fflate` (`^0.8.4`, pure JS, zero transitive dependencies, Workers-native `Uint8Array` ZIP).
   - Implement a small, self-contained OOXML workbook builder `src/utils/xlsx.ts` generating valid `.xlsx` files (ZIP containing `[Content_Types].xml`, `_rels/.rels`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/worksheets/sheet{1..n}.xml` with proper XML escaping and `inlineStr` cells).
   - Update `src/routes/transacciones.ts` to use `src/utils/xlsx.ts`, preserving exact HTTP headers (`Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename=Resumen_Periodo_${periodoId}.xlsx`), sheet names (`Gastos`, `Ingresos`, `Ahorros`), column headers (`Fecha`, `Descripción`, `Monto Formateado`, `Nota/Origen`), and currency formatting (`$ X.XX` / `U$S X.XX`).
3. **Add characterization/unit tests for `/transacciones/exportar`:**
   - Add `tests/transacciones-export.test.ts` verifying:
     - `400` when `periodo_id` is missing or invalid.
     - `200` with exact `Content-Type` and `Content-Disposition` headers.
     - Response body is a valid ZIP (`PK` signature) decompressible with `fflate.unzipSync`, containing `xl/workbook.xml` with sheets `Gastos`, `Ingresos`, `Ahorros`, and worksheet XMLs containing expected headers, formatted ARS/USD amounts, combined `origen - nota` savings notes, and properly XML-escaped special characters (`&`, `<`, `>`, `"`, `'`).
4. **Clear `.github/sca-baseline.json`:**
   - Set `"advisories": []` and update `"updatedAt"` and `"note"`.
   - Keep `scripts/sca-gate.sh` and `.github/workflows/ci.yml` untouched (they already handle an empty `advisories: []` baseline cleanly and fail on any new high/critical GHSA).

### Out of Scope
- Upgrading `hono` to `5.x` (major breaking release).
- Changing any API route contracts, D1 schema, migrations, or CORS/auth policy (tracked in `api-access-control`).
- Modifying `.github/workflows/**` or `wrangler.toml`.

## 2. Acceptance Criteria

- **S1 — Zero Production High/Critical Advisories:**
  - *Given* updated `package.json`, `package-lock.json`, and `.github/sca-baseline.json` (`advisories: []`),
  - *When* running `npm audit --omit=dev --audit-level=high` and `make scan`,
  - *Then* both exit `0`, `total_high_critical` is `0`, and `baseline_count` is `0`.

- **S2 — XLSX Export Contract Preserved:**
  - *Given* a seeded period with gastos (ARS), ingresos (ARS), and ahorros (ARS & USD, including XML special characters like `&` and `<`),
  - *When* calling `GET /transacciones/exportar?periodo_id=<id>`,
  - *Then* the response is HTTP `200` with `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` and `Content-Disposition: attachment; filename=Resumen_Periodo_<id>.xlsx`, and unzipping the response body yields a valid OOXML `.xlsx` archive with sheets `Gastos`, `Ingresos`, `Ahorros` and exact formatted cell values.

- **S3 — Invalid Export Requests Rejected:**
  - *Given* `GET /transacciones/exportar` without `periodo_id` or with `periodo_id=abc` / `periodo_id=0`,
  - *When* the request is processed,
  - *Then* it returns HTTP `400` with `{ error }` matching the existing error contract.

- **S4 — Full Local Quality & Dry-Run Build Gate:**
  - *Given* the completed changes,
  - *When* running `make fmt && make lint && make test && make scan && WRANGLER_SEND_METRICS=false make build`,
  - *Then* all commands exit `0` with zero warnings/errors and all existing + new tests pass.

## 3. Risks & Mitigations

- **Excel/LibreOffice compatibility of generated OOXML:** Using standard strict OOXML minimal structure (`[Content_Types].xml`, `_rels/.rels`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/worksheets/sheetN.xml`) with `inlineStr` cells and `xml:space="preserve"` is universally supported by Microsoft Excel, LibreOffice Calc, and Google Sheets without requiring a sharedStrings table.
- **Control characters in user text:** Strip invalid XML 1.0 control characters (`[\x00-\x08\x0B\x0C\x0E-\x1F]`) before writing cell text so malformed descriptions can never corrupt the workbook XML.
