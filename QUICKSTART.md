# MisFinanzas API - Quickstart

Esta guía te permite levantar la API en pocos minutos.

## Requisitos

- Node.js 20+
- npm
- Cuenta de Cloudflare
- Wrangler autenticado

## 1) Instalar dependencias

```bash
npm install
```

## 2) Completar D1 en wrangler.toml

Editar los placeholders en [wrangler.toml](wrangler.toml):

- REPLACE_WITH_PROD_DB_ID
- REPLACE_WITH_PREVIEW_DB_ID

No tocar el `database_id` de `env.local`: es un centinela solo local y nunca se reemplaza por un ID real.

## 3) Aplicar migraciones D1 (local / preview)

El schema se aplica mediante migraciones versionadas en [migrations/](migrations):

```bash
npx wrangler d1 migrations apply misfinanzas-db-local --env local --local
```

Opcional preview:

```bash
npx wrangler d1 migrations apply misfinanzas-db-preview --env preview --remote
```

Opcional datos de prueba en local (nunca contra producción):

```bash
./scripts/seed-d1.sh --env local
```

## 4) Levantar en desarrollo

```bash
npm run dev
```

## 5) Verificar salud

```bash
curl -X GET http://127.0.0.1:8787/health
```

Respuesta esperada:

```json
{
  "status": "ok",
  "timestamp": "2026-04-20T12:00:00.000Z"
}
```

## 6) Validar calidad, tests y build

```bash
make fmt && make lint && make test && make build
```

## Documentación completa

- Setup detallado: [SETUP.md](SETUP.md)
- Resumen del proyecto: [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md)
- Guía principal (endpoints, curl, tablas): [README.md](README.md)
