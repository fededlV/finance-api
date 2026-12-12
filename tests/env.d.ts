import type { D1Migration } from '@cloudflare/vitest-plugin';
import type { Env as AppEnv } from '../src/types/env';

declare global {
  namespace Cloudflare {
    interface Env extends AppEnv {
      TEST_MIGRATIONS: D1Migration[];
      TEST_SEED_SQL: string;
      TEST_MINIMAL_SEED_SQL: string;
      TEST_SCHEMA_SQL: string;
      migrationTestDB: D1Database;
      schemaParityDB: D1Database;
    }
  }
}
