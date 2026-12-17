# MisFinanzas API

Backend serverless de la app mobile MisFinanzas para gestionar gastos, ahorros, presupuestos y reportes mensuales.

## Documentación relacionada

- Inicio rápido: [QUICKSTART.md](QUICKSTART.md)
- Setup paso a paso: [SETUP.md](SETUP.md)
- Resumen ejecutivo: [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md)

## Qué resuelve esta API

- Autenticación multi-usuario (`POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all`, `GET /auth/me`) con PBKDF2-SHA256, JWT `HS256` (15m), refresh tokens rotativos en D1 y rate limiting nativo (`[[ratelimits]]`).
- Aislamiento estricto por usuario (`usuario_id` en `periodos`), CORS por allowlist (`ALLOWED_ORIGINS`, sin `credentials: true` ni `ngrok-skip-browser-warning`) y headers de seguridad.
- Gestión de períodos mensuales con endpoint de período actual (auto-creable usando mes/año **UTC**).
- CRUD de gastos con filtros por período, categoría y rango de fechas.
- CRUD de ingresos con filtro por período.
- CRUD de ahorros con filtros por período y moneda (`ARS`/`USD`).
- Presupuestos por categoría/período (`POST /presupuestos` devuelve `409 Conflict` si el par `(periodo_id, categoria_id)` ya existe; usar `PATCH /presupuestos/:id` para actualizar el límite).
- Reporte consolidado por período, comparativa contra período anterior y exportación a Excel (`.xlsx`).
- Validación de payloads con Zod y manejo centralizado de errores.

## Stack

- Runtime: Cloudflare Workers
- Framework HTTP: Hono 4+
- Lenguaje: TypeScript (strict)
- Base de datos: Cloudflare D1 (SQLite serverless)
- Exportación XLSX: `fflate` (OOXML)
- Calidad y Tests: `oxlint`, `oxfmt`, Vitest (`@cloudflare/vitest-plugin`)
- Tooling: Wrangler 4

## Requisitos

- Node.js 20+
- npm
- Cuenta Cloudflare con D1 habilitado
- Wrangler autenticado (npx wrangler login)

## Inicio rápido

1. Instalar dependencias:

```bash
make setup
```

2. Aplicar migraciones D1 en entorno local:

```bash
npx wrangler d1 migrations apply misfinanzas-db-local --env local --local
```

3. Levantar API en local:

```bash
npm run dev
```

4. Verificar health:

```bash
curl -X GET http://127.0.0.1:8787/health
```

## Scripts

- `make setup`: instala dependencias (`npm ci`).
- `npm run dev`: ejecuta Worker local.
- `make fmt` / `make fmt-fix`: verifica o corrige formato (`oxfmt`).
- `make lint`: ejecuta `oxlint`, `tsc --noEmit` y la guarda de aislamiento D1 de `wrangler.toml`.
- `make test`: ejecuta Vitest (D1 local efímero) y tests de guardas de `scripts/seed-d1.sh` y `scripts/check-wrangler-db-isolation.sh`.
- `make scan`: auditoría SCA de dependencias de producción.
- `make build`: dry-run del bundle del Worker sin subir a Cloudflare.
- `npm run deploy`: despliega a Cloudflare (producción, requiere aprobación humana).
- `npm run cf-typegen`: regenera tipos de bindings de Worker.

## Entornos y D1

La configuración de bindings está en [wrangler.toml](wrangler.toml) y contempla:

- Producción (default): misfinanzas-db
- Preview: misfinanzas-db-preview
- Local: misfinanzas-db-local (solo local: `database_id` centinela, `--env local --remote` falla por diseño)

> **`env.local` es solo local.** Su `database_id` en `wrangler.toml` es el centinela `00000000-0000-4000-8000-000000000000`: ninguna base remota tiene ese id, así que cualquier comando con `--env local --remote` falla a propósito. `make lint` lo verifica con `./scripts/check-wrangler-db-isolation.sh`.
>
> **Reconstrucción única tras actualizar:** el archivo SQLite local cambia de nombre al cambiar el id, así que la base local arranca vacía (el archivo viejo queda intacto en `.wrangler/state/`). Reconstruir con:
>
> ```bash
> npx wrangler d1 migrations apply misfinanzas-db-local --env local --local
> ./scripts/seed-d1.sh --env local
> ```

Comandos útiles:

```bash
# Ejecutar API en entorno local definido en wrangler.toml
npx wrangler dev --env local

# Ejecutar API en entorno por defecto
npm run dev

# Deploy a producción
npm run deploy
```

## Base de datos

- Migraciones (fuente de verdad): [migrations/](migrations)
- Snapshot de referencia sincronizado: [src/db/schema.sql](src/db/schema.sql)
- Seed de pruebas (solo local/preview): [src/db/seed.sql](src/db/seed.sql)

### Modelo de datos

- `usuarios`: cuentas de usuario (`email` único case-insensitive, `password_hash` PBKDF2-SHA256).
- `refresh_tokens`: sesiones rotativas con hash SHA-256, `familia_id`, ventana de gracia de 10s y vida máxima absoluta de 90 días.
- `categorias`: catálogo global de solo lectura (autenticado).
- `periodos`: período mensual (`UNIQUE(usuario_id, mes, anio)` + índice parcial para períodos legacy `usuario_id IS NULL`).
- `gastos`: movimientos de egreso (montos `INTEGER` en centavos).
- `ingresos`: movimientos de ingreso (montos `INTEGER` en centavos).
- `ahorros`: movimientos de ahorro en `ARS`/`USD` (montos `INTEGER` en centavos).
- `presupuestos`: límites por categoría y período (`UNIQUE(periodo_id, categoria_id)`).

Índices principales:

- `gastos`: `periodo_id`, `categoria_id`, `fecha`
- `ingresos`: `periodo_id`
- `ahorros`: `periodo_id`, `moneda`

### Datos iniciales

El schema inserta 8 categorías por defecto con INSERT OR IGNORE:

- Alimentación
- Transporte
- Salud
- Entretenimiento
- Servicios
- Indumentaria
- Educación
- Otros

### Cargar datos de ejemplo (solo local / preview)

El script [src/db/seed.sql](src/db/seed.sql) es **destructivo** (limpia e inserta períodos, gastos, ingresos, ahorros y presupuestos de prueba, manteniendo intactas las categorías). **Nunca ejecutar contra producción (`misfinanzas-db`).** Usar siempre el wrapper con guardas:

```bash
# En entorno local de wrangler
./scripts/seed-d1.sh --env local

# En entorno preview (requiere confirmación explícita)
./scripts/seed-d1.sh --env preview --i-know-this-wipes-preview
```

## Convenciones de API

- Respuesta exitosa estándar: { data: ... }
- Excepción: endpoints de resumen responden objeto directo.
- Respuesta de error: { error: string, details?: any }
- Códigos frecuentes: 200, 201, 204, 400, 404, 409, 422, 500

## Endpoints

### Health

- GET /health

### Categorías

- GET /categorias

### Períodos

- GET /periodos
- GET /periodos/actual
- GET /periodos/:id
- POST /periodos
- PATCH /periodos/:id

### Gastos

- GET /gastos?periodo_id=&categoria_id=&fecha_desde=&fecha_hasta=
- GET /gastos/:id
- POST /gastos
- PUT /gastos/:id
- PATCH /gastos/:id
- DELETE /gastos/:id

### Ingresos

- GET /ingresos?periodo_id=
- GET /ingresos/:id
- POST /ingresos
- PATCH /ingresos/:id
- DELETE /ingresos/:id

### Ahorros

- GET /ahorros?periodo_id=&moneda=
- GET /ahorros/:id
- POST /ahorros
- PATCH /ahorros/:id
- DELETE /ahorros/:id

### Presupuestos

- GET /presupuestos?periodo_id=
- POST /presupuestos (devuelve `409 Conflict` si el par `(periodo_id, categoria_id)` ya existe)
- PATCH /presupuestos/:id
- DELETE /presupuestos/:id

### Resumen

- GET /resumen/:periodo_id
- GET /resumen/:periodo_id/comparativa

### Transacciones (Exportación)

- GET /transacciones/exportar?periodo_id=

## Ejemplos de uso (curl)

### Crear período

```bash
curl -X POST http://127.0.0.1:8787/periodos \
  -H "Content-Type: application/json" \
  -d '{
    "mes": 6,
    "anio": 2026,
    "dinero_inicial": 350000,
    "tipo_cambio_usd": 1150
  }'
```

### Crear gasto

```bash
curl -X POST http://127.0.0.1:8787/gastos \
  -H "Content-Type: application/json" \
  -d '{
    "periodo_id": 1,
    "categoria_id": 1,
    "descripcion": "Supermercado",
    "monto": 24500,
    "fecha": "2026-06-12",
    "nota": "Compra semanal"
  }'
```

### Listar gastos con filtros

```bash
curl -X GET "http://127.0.0.1:8787/gastos?periodo_id=1&fecha_desde=2026-06-01&fecha_hasta=2026-06-30"
```

### Crear ahorro

```bash
curl -X POST http://127.0.0.1:8787/ahorros \
  -H "Content-Type: application/json" \
  -d '{
    "periodo_id": 1,
    "descripcion": "Fondo emergencia",
    "monto": 50000,
    "moneda": "ARS",
    "origen": "Transferencia",
    "fecha": "2026-06-15"
  }'
```

### Crear presupuesto (actualizar límite con `PATCH /presupuestos/:id`)

```bash
curl -X POST http://127.0.0.1:8787/presupuestos \
  -H "Content-Type: application/json" \
  -d '{
    "periodo_id": 1,
    "categoria_id": 1,
    "monto_limite": 120000
  }'
```

### Obtener resumen

```bash
curl -X GET http://127.0.0.1:8787/resumen/1
```

### Obtener comparativa

```bash
curl -X GET http://127.0.0.1:8787/resumen/1/comparativa
```

## Estructura técnica

```txt
migrations/                 # migraciones D1 (fuente de verdad del schema)
scripts/                    # guardas de seed D1 y SCA (seed-d1.sh, test-seed-d1.sh, check-wrangler-db-isolation.sh, test-wrangler-db-isolation.sh, sca-gate.sh)
src/
  index.ts                  # bootstrap de Hono y registro de rutas
  db/
    schema.sql              # snapshot sincronizado del schema y categorías iniciales
    seed.sql                # dataset destructivo de prueba (solo local/preview)
  routes/                   # capa HTTP (parámetros, status, contrato)
  services/                 # lógica de negocio y SQL
  schemas/                  # validación Zod
  middlewares/              # validación y error handling
  types/                    # contratos de tipos compartidos
  utils/                    # generador OOXML .xlsx (fflate)
tests/                      # suite Vitest + @cloudflare/vitest-plugin (D1 local efímero)
```

## Flujo recomendado para desarrollo

1. Levantar API con `npm run dev`.
2. Probar endpoints críticos (`health`, `periodos`, `gastos`, `ingresos`, `resumen`, `transacciones/exportar`).
3. Validar casos de error (`400`, `404`, `409`, `422`).
4. Ejecutar `make fmt && make lint && make test && make build` antes de abrir PR.
