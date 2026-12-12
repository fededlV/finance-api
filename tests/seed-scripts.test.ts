import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const splitSqlStatements = (sql: string): string[] => {
  const withoutComments = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  return withoutComments
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
};

const runSeedSql = async (sql: string): Promise<void> => {
  const statements = splitSqlStatements(sql);
  await env.financeDB.batch(statements.map((statement) => env.financeDB.prepare(statement)));
};

describe('Seed SQL scripts against migrated local D1', () => {
  it('executes src/db/seed.sql cleanly, resets ingresos + sqlite_sequence, preserves categorias, and seeds expected rows', async () => {
    // Seed a pre-existing period and ingreso so sqlite_sequence tracks 'ingresos'
    await env.financeDB
      .prepare('INSERT INTO periodos (mes, anio, dinero_inicial) VALUES (1, 2026, 100000)')
      .run();
    const insertedPeriodo = await env.financeDB
      .prepare('SELECT id FROM periodos WHERE mes = 1 AND anio = 2026')
      .first<{ id: number }>();
    expect(insertedPeriodo).not.toBeNull();

    await env.financeDB
      .prepare(
        "INSERT INTO ingresos (periodo_id, descripcion, monto, fecha) VALUES (?, 'Sueldo previo', 500000, '2026-01-05')",
      )
      .bind(insertedPeriodo!.id)
      .run();

    const seqBefore = await env.financeDB
      .prepare("SELECT name, seq FROM sqlite_sequence WHERE name = 'ingresos'")
      .first<{ name: string; seq: number }>();
    expect(seqBefore).not.toBeNull();

    // Execute src/db/seed.sql (including PRAGMA foreign_keys = ON)
    await runSeedSql(env.TEST_SEED_SQL);

    // Falsifiable check: ingresos table is empty AND sqlite_sequence row for 'ingresos' is removed
    const ingresosCount = await env.financeDB
      .prepare('SELECT COUNT(*) as total FROM ingresos')
      .first<{ total: number }>();
    expect(ingresosCount?.total).toBe(0);

    const seqAfter = await env.financeDB
      .prepare("SELECT name FROM sqlite_sequence WHERE name = 'ingresos'")
      .first<{ name: string }>();
    expect(seqAfter).toBeNull();

    // Categories remain intact (all 8)
    const categoriasCount = await env.financeDB
      .prepare('SELECT COUNT(*) as total FROM categorias')
      .first<{ total: number }>();
    expect(categoriasCount?.total).toBe(8);

    // Expected seeded row counts
    const [periodos, gastos, ahorros, presupuestos] = await Promise.all([
      env.financeDB.prepare('SELECT COUNT(*) as total FROM periodos').first<{ total: number }>(),
      env.financeDB.prepare('SELECT COUNT(*) as total FROM gastos').first<{ total: number }>(),
      env.financeDB.prepare('SELECT COUNT(*) as total FROM ahorros').first<{ total: number }>(),
      env.financeDB
        .prepare('SELECT COUNT(*) as total FROM presupuestos')
        .first<{ total: number }>(),
    ]);

    expect(periodos?.total).toBe(3);
    expect(gastos?.total).toBe(15);
    expect(ahorros?.total).toBe(6);
    expect(presupuestos?.total).toBe(14);
  });

  it('executes root seed.sql idempotently without errors', async () => {
    await runSeedSql(env.TEST_MINIMAL_SEED_SQL);
    await runSeedSql(env.TEST_MINIMAL_SEED_SQL);

    const rows = await env.financeDB
      .prepare('SELECT id, mes, anio, dinero_inicial FROM periodos WHERE id = 1')
      .all<{ id: number; mes: number; anio: number; dinero_inicial: number }>();

    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]).toEqual({
      id: 1,
      mes: 5,
      anio: 2026,
      dinero_inicial: 0,
    });
  });
});
