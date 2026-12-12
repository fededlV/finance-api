# MisFinanzas API - Setup

Guía completa de configuración para desarrollo y despliegue en Cloudflare Workers con D1.

## Requisitos del entorno

- Node.js 20 o superior
- npm
- Wrangler CLI (se instala como dependencia dev del proyecto)
- Cuenta de Cloudflare con acceso a D1

## Instalación

```bash
npm install
```

## Configuración de Cloudflare

### 1) Login en Cloudflare

```bash
npx wrangler login
```

### 2) Crear bases D1

Producción:

```bash
npx wrangler d1 create misfinanzas-db
```

Preview:

```bash
npx wrangler d1 create misfinanzas-db-preview
```

Local dedicada (opcional):

```bash
npx wrangler d1 create misfinanzas-db-local
```

### 3) Actualizar binding DB

Completar IDs en [wrangler.toml](wrangler.toml) usando los valores devueltos por `wrangler d1 create`.

## Variables y secretos de autenticación

Copiar `.dev.vars.example` a `.dev.vars` (nunca commitear `.dev.vars`) para desarrollo local:

- `JWT_SECRET`: secreto aleatorio de al menos 32 caracteres (`HS256`).
- `ALLOWED_ORIGINS`: lista opcional separada por comas de orígenes web permitidos (vacío rechaza todos los orígenes web; los clientes móviles nativos sin `Origin` funcionan normalmente).
- `OWNER_EMAIL` + `OWNER_CLAIM_TOKEN`: secretos temporales de un solo uso para reclamar períodos legacy en producción durante el rollout inicial (borrar con `wrangler secret delete` una vez reclamados).

En preview/producción configurar con `npx wrangler secret put <NOMBRE>` (y verificar que la cuenta esté en **Workers Paid** para el presupuesto de CPU de PBKDF2 100k y `[[ratelimits]]`).

## Aplicar migraciones de schema

El schema de D1 está versionado en [migrations/](migrations) (`src/db/schema.sql` es un snapshot sincronizado de referencia; no inicializar la base directamente desde el snapshot porque saltea la tabla `d1_migrations`).

Local (usar siempre `--local`, nunca `--remote` con `--env local`):

```bash
npx wrangler d1 migrations apply misfinanzas-db-local --env local --local
```

Preview:

```bash
npx wrangler d1 migrations apply misfinanzas-db-preview --env preview --remote
```

Producción (solo con autorización explícita):

```bash
npx wrangler d1 migrations apply misfinanzas-db --remote
```

## Cargar datos de prueba (solo local / preview)

Nunca ejecutar seeds destructivos contra producción. Usar siempre el wrapper con guardas:

```bash
./scripts/seed-d1.sh --env local
# O en preview (requiere confirmación explícita):
./scripts/seed-d1.sh --env preview --i-know-this-wipes-preview
```

## Scripts del proyecto

- `make setup`: instala dependencias (`npm ci`).
- `npm run dev`: ejecuta Worker en local.
- `make fmt` / `make fmt-fix`: verifica o corrige formato (`oxfmt`).
- `make lint`: ejecuta `oxlint` y `tsc --noEmit`.
- `make test`: ejecuta Vitest (D1 local efímero) y tests de guardas de `scripts/seed-d1.sh`.
- `make scan`: auditoría SCA de dependencias de producción.
- `make build`: dry-run del bundle del Worker sin subir a Cloudflare.
- `npm run deploy`: despliegue a Cloudflare (producción, requiere aprobación humana).
- `npm run cf-typegen`: genera tipos de bindings.

## Flujo recomendado de desarrollo

1. Ejecutar `make fmt && make lint && make test && make build` antes de abrir PR.
2. Ejecutar `npm run dev` y validar endpoints críticos.
3. Probar casos de error 422, 404 y 409 con payloads inválidos o duplicados.

## Estructura técnica clave

- Entrada: [src/index.ts](src/index.ts)
- Schema SQL: [src/db/schema.sql](src/db/schema.sql)
- Rutas: [src/routes](src/routes)
- Servicios SQL: [src/services](src/services)
- Validación: [src/schemas](src/schemas)
- Middlewares: [src/middlewares](src/middlewares)
- Tipos: [src/types](src/types)

## Verificación rápida post-setup

```bash
curl -X GET http://127.0.0.1:8787/health
```

Si responde `status: ok`, la API está operativa.
