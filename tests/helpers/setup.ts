import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach } from 'vitest';

beforeAll(async () => {
  await applyD1Migrations(env.financeDB, env.TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.financeDB.batch([
    env.financeDB.prepare('DELETE FROM presupuestos'),
    env.financeDB.prepare('DELETE FROM ahorros'),
    env.financeDB.prepare('DELETE FROM ingresos'),
    env.financeDB.prepare('DELETE FROM gastos'),
    env.financeDB.prepare('DELETE FROM periodos'),
    env.financeDB.prepare('DELETE FROM refresh_tokens'),
    env.financeDB.prepare('DELETE FROM usuarios'),
  ]);
});
