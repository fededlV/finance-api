import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrationsPath = path.join(import.meta.dirname, 'migrations');
  const [migrations, seedSql, minimalSeedSql] = await Promise.all([
    readD1Migrations(migrationsPath),
    readFile(path.join(import.meta.dirname, 'src/db/seed.sql'), 'utf8'),
    readFile(path.join(import.meta.dirname, 'seed.sql'), 'utf8'),
  ]);

  return {
    plugins: [
      cloudflareTest({
        wrangler: {
          configPath: './wrangler.toml',
          environment: 'local',
        },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            TEST_SEED_SQL: seedSql,
            TEST_MINIMAL_SEED_SQL: minimalSeedSql,
          },
        },
      }),
    ],
    test: {
      setupFiles: ['./tests/helpers/setup.ts'],
    },
  };
});
