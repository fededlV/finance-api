import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const splitSqlStatements = (sql: string): string[] => {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((stmt) => stmt.trim())
    .filter((stmt) => stmt.length > 0);
};

const normalizeSql = (sql: string): string => {
  return sql
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*,\s*/g, ', ')
    .replace(/CREATE TABLE IF NOT EXISTS /gi, 'CREATE TABLE ')
    .replace(/CREATE UNIQUE INDEX IF NOT EXISTS /gi, 'CREATE UNIQUE INDEX ')
    .replace(/CREATE INDEX IF NOT EXISTS /gi, 'CREATE INDEX ')
    .replace(/"periodos"/g, 'periodos')
    .trim();
};

describe('Migration 0002 survival & schema.sql parity (S7)', () => {
  it('preserves all pre-existing periodos and child rows across 0002 rebuild and matches schema.sql', async () => {
    const db = env.migrationTestDB;

    // 1. Apply only 0000 + 0001 on an un-migrated isolated D1 database
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(0, 2));

    // 2. Seed pre-existing live rows in all 5 tables
    await db.batch([
      db.prepare(
        `INSERT INTO periodos (id, mes, anio, dinero_inicial, tipo_cambio_usd) VALUES (10, 4, 2026, 500000, 1200.5)`,
      ),
      db.prepare(
        `INSERT INTO periodos (id, mes, anio, dinero_inicial, tipo_cambio_usd) VALUES (20, 5, 2026, 600000, NULL)`,
      ),
      db.prepare(
        `INSERT INTO gastos (id, periodo_id, categoria_id, descripcion, monto, fecha, nota) VALUES (101, 10, 1, 'Supermercado', 15000, '2026-04-05', 'semanal')`,
      ),
      db.prepare(
        `INSERT INTO gastos (id, periodo_id, categoria_id, descripcion, monto, fecha, nota) VALUES (102, 20, 2, 'Subte', 2500, '2026-05-02', NULL)`,
      ),
      db.prepare(
        `INSERT INTO ingresos (id, periodo_id, descripcion, monto, fecha, nota) VALUES (201, 10, 'Sueldo', 900000, '2026-04-01', NULL)`,
      ),
      db.prepare(
        `INSERT INTO ahorros (id, periodo_id, descripcion, monto, moneda, origen, fecha, nota) VALUES (301, 10, 'Fondo', 50000, 'ARS', 'Banco', '2026-04-10', NULL)`,
      ),
      db.prepare(
        `INSERT INTO presupuestos (id, periodo_id, categoria_id, monto_limite) VALUES (401, 10, 1, 100000)`,
      ),
    ]);

    // 3. Apply 0002_add_auth_multiuser.sql on top of live rows
    await applyD1Migrations(db, env.TEST_MIGRATIONS.slice(2));

    // 4. Assert every pre-existing row & ID survived intact with usuario_id = NULL
    const periodos = await db
      .prepare('SELECT id, usuario_id, mes, anio, dinero_inicial FROM periodos ORDER BY id')
      .all<{
        id: number;
        usuario_id: number | null;
        mes: number;
        anio: number;
        dinero_inicial: number;
      }>();
    expect(periodos.results).toEqual([
      { id: 10, usuario_id: null, mes: 4, anio: 2026, dinero_inicial: 500000 },
      { id: 20, usuario_id: null, mes: 5, anio: 2026, dinero_inicial: 600000 },
    ]);

    const gastos = await db
      .prepare('SELECT id, periodo_id, monto, descripcion FROM gastos ORDER BY id')
      .all();
    expect(gastos.results).toEqual([
      { id: 101, periodo_id: 10, monto: 15000, descripcion: 'Supermercado' },
      { id: 102, periodo_id: 20, monto: 2500, descripcion: 'Subte' },
    ]);

    const ingresos = await db.prepare('SELECT id, periodo_id, monto FROM ingresos').all();
    expect(ingresos.results).toEqual([{ id: 201, periodo_id: 10, monto: 900000 }]);

    const ahorros = await db.prepare('SELECT id, periodo_id, monto, moneda FROM ahorros').all();
    expect(ahorros.results).toEqual([{ id: 301, periodo_id: 10, monto: 50000, moneda: 'ARS' }]);

    const presupuestos = await db
      .prepare('SELECT id, periodo_id, categoria_id, monto_limite FROM presupuestos')
      .all();
    expect(presupuestos.results).toEqual([
      { id: 401, periodo_id: 10, categoria_id: 1, monto_limite: 100000 },
    ]);

    // 5. Foreign key check must be empty
    const fkCheck = await db.prepare('PRAGMA foreign_key_check').all();
    expect(fkCheck.results).toEqual([]);

    // 6. sqlite_sequence high-water marks preserved (>= MAX(id))
    const seqRows = await db
      .prepare('SELECT name, seq FROM sqlite_sequence')
      .all<{ name: string; seq: number }>();
    const seqMap = new Map(seqRows.results.map((r) => [r.name, r.seq]));
    expect(seqMap.get('periodos')).toBeGreaterThanOrEqual(20);
    expect(seqMap.get('gastos')).toBeGreaterThanOrEqual(102);
    expect(seqMap.get('ingresos')).toBeGreaterThanOrEqual(201);
    expect(seqMap.get('ahorros')).toBeGreaterThanOrEqual(301);
    expect(seqMap.get('presupuestos')).toBeGreaterThanOrEqual(401);

    // 7. Partial unique index prevents duplicate NULL-owner (mes, anio)
    await expect(
      db.prepare('INSERT INTO periodos (mes, anio, dinero_inicial) VALUES (4, 2026, 0)').run(),
    ).rejects.toThrow(/UNIQUE constraint failed/);

    // 8. ON DELETE CASCADE still works after rebuild
    await db.prepare('DELETE FROM periodos WHERE id = 10').run();
    const remainingGastos = await db.prepare('SELECT id FROM gastos').all();
    expect(remainingGastos.results).toEqual([{ id: 102 }]);
    expect((await db.prepare('SELECT COUNT(*) as c FROM ingresos').first<{ c: number }>())?.c).toBe(
      0,
    );
    expect((await db.prepare('SELECT COUNT(*) as c FROM ahorros').first<{ c: number }>())?.c).toBe(
      0,
    );
    expect(
      (await db.prepare('SELECT COUNT(*) as c FROM presupuestos').first<{ c: number }>())?.c,
    ).toBe(0);

    // 9. Parity check: normalized sqlite_master of schema.sql matches migrated DB
    const schemaDb = env.schemaParityDB;
    const schemaStatements = splitSqlStatements(env.TEST_SCHEMA_SQL);
    await schemaDb.batch(schemaStatements.map((stmt) => schemaDb.prepare(stmt)));

    const queryMaster = async (target: D1Database) => {
      const res = await target
        .prepare(
          `SELECT type, name, sql FROM sqlite_master
           WHERE type IN ('table', 'index')
             AND name NOT LIKE 'sqlite_%'
             AND name != 'd1_migrations'
             AND sql IS NOT NULL
           ORDER BY type, name`,
        )
        .all<{ type: string; name: string; sql: string }>();
      return res.results.map((row) => ({
        type: row.type,
        name: row.name,
        sql: normalizeSql(row.sql),
      }));
    };

    expect(await queryMaster(schemaDb)).toEqual(await queryMaster(db));
  });
});
