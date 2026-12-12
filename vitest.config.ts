import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrationsPath = path.join(import.meta.dirname, 'migrations');
  const [migrations, seedSql, minimalSeedSql, schemaSql] = await Promise.all([
    readD1Migrations(migrationsPath),
    readFile(path.join(import.meta.dirname, 'src/db/seed.sql'), 'utf8'),
    readFile(path.join(import.meta.dirname, 'seed.sql'), 'utf8'),
    readFile(path.join(import.meta.dirname, 'src/db/schema.sql'), 'utf8'),
  ]);

  return {
    plugins: [
      cloudflareTest({
        wrangler: {
          configPath: './wrangler.toml',
          environment: 'local',
        },
        miniflare: {
          d1Databases: {
            migrationTestDB: 'migration-test-db',
            schemaParityDB: 'schema-parity-db',
          },
          bindings: {
            JWT_SECRET: '0123456789abcdef0123456789abcdef-vitest-secret',
            ALLOWED_ORIGINS: 'https://app.misfinanzas.com,http://localhost:8081',
            OWNER_EMAIL: 'owner-reserved@example.com',
            OWNER_CLAIM_TOKEN: 'owner-claim-secret-token-2026',
            TEST_MIGRATIONS: migrations,
            TEST_SEED_SQL: seedSql,
            TEST_MINIMAL_SEED_SQL: minimalSeedSql,
            TEST_SCHEMA_SQL: schemaSql,
          },
        },
      }),
    ],
    test: {
      setupFiles: ['./tests/helpers/setup.ts'],
    },
  };
});
