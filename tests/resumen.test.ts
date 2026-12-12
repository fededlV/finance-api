import { SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import app from '../src/index';
import { createSignedAuthHeaders, registerTestUser } from './helpers/auth';

describe('Resumen & Balance Invariants', () => {
  it('computes ARS balance excluding USD savings and calculates budget usage', async () => {
    const { authHeaders, jsonHeaders } = await registerTestUser();
    const periodRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ mes: 6, anio: 2026, dinero_inicial: 100000, tipo_cambio_usd: 1200 }),
    });
    const { data: periodo } = (await periodRes.json()) as { data: { id: number } };

    // Income: +50000 -> total_ingresado = 150000
    await SELF.fetch('http://example.com/ingresos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        descripcion: 'Bono',
        monto: 50000,
        fecha: '2026-06-02',
      }),
    });

    // Expense cat 1: 40000
    await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        categoria_id: 1,
        descripcion: 'Supermercado',
        monto: 40000,
        fecha: '2026-06-05',
      }),
    });

    // ARS savings: 20000 (affects ARS balance)
    await SELF.fetch('http://example.com/ahorros', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        descripcion: 'Fondo ARS',
        monto: 20000,
        moneda: 'ARS',
        fecha: '2026-06-06',
      }),
    });

    // USD savings: 10000 cents ($100 USD) — must NOT reduce ARS saldo_disponible
    await SELF.fetch('http://example.com/ahorros', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        descripcion: 'Dólares',
        monto: 10000,
        moneda: 'USD',
        fecha: '2026-06-07',
      }),
    });

    // Budget cat 1: 50000 -> 40000 / 50000 = 80%
    await SELF.fetch('http://example.com/presupuestos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        categoria_id: 1,
        monto_limite: 50000,
      }),
    });

    const resumenRes = await SELF.fetch(`http://example.com/resumen/${periodo.id}`, {
      headers: authHeaders,
    });
    expect(resumenRes.status).toBe(200);
    const resumen = (await resumenRes.json()) as {
      total_ingresado: number;
      total_gastado: number;
      total_ahorrado_ars: number;
      total_ahorrado_usd: number;
      saldo_disponible: number;
      gastos_por_categoria: Array<{ categoria_id: number; total: number; porcentaje: number }>;
      presupuestos_estado: Array<{ categoria_id: number; porcentaje_usado: number }>;
    };

    expect(resumen.total_ingresado).toBe(150000);
    expect(resumen.total_gastado).toBe(40000);
    expect(resumen.total_ahorrado_ars).toBe(20000);
    expect(resumen.total_ahorrado_usd).toBe(10000);
    expect(resumen.saldo_disponible).toBe(90000);
    expect(resumen.gastos_por_categoria.find((c) => c.categoria_id === 1)).toMatchObject({
      total: 40000,
      porcentaje: 100,
    });
    expect(resumen.presupuestos_estado[0]).toMatchObject({
      categoria_id: 1,
      porcentaje_usado: 80,
    });
  });

  it('computes month-over-month comparativa between consecutive periods', async () => {
    const { authHeaders, jsonHeaders } = await registerTestUser();
    const prevRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ mes: 7, anio: 2026, dinero_inicial: 100000 }),
    });
    const { data: prev } = (await prevRes.json()) as { data: { id: number } };

    const currRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ mes: 8, anio: 2026, dinero_inicial: 100000 }),
    });
    const { data: curr } = (await currRes.json()) as { data: { id: number } };

    await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: prev.id,
        categoria_id: 1,
        descripcion: 'Julio',
        monto: 20000,
        fecha: '2026-07-10',
      }),
    });

    await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: curr.id,
        categoria_id: 1,
        descripcion: 'Agosto',
        monto: 30000,
        fecha: '2026-08-10',
      }),
    });

    const compRes = await SELF.fetch(`http://example.com/resumen/${curr.id}/comparativa`, {
      headers: authHeaders,
    });
    expect(compRes.status).toBe(200);
    const comp = (await compRes.json()) as {
      periodo_actual: { total_gastado: number };
      periodo_anterior: { total_gastado: number };
      variacion_gastos_pct: number;
    };

    expect(comp.periodo_actual.total_gastado).toBe(30000);
    expect(comp.periodo_anterior.total_gastado).toBe(20000);
    expect(comp.variacion_gastos_pct).toBe(50);
  });

  it('GET /resumen/:periodo_id returns 404 when period does not exist (never 200 fallback)', async () => {
    const { authHeaders } = await registerTestUser();
    const res = await SELF.fetch('http://example.com/resumen/999999', { headers: authHeaders });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Periodo no encontrado.');
  });

  it('GET /resumen/:periodo_id returns 400 on invalid periodo_id', async () => {
    const { authHeaders } = await registerTestUser();
    const res = await SELF.fetch('http://example.com/resumen/abc', { headers: authHeaders });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(typeof body.error).toBe('string');
  });

  it('GET /resumen/:periodo_id returns 500 when D1 throws (never 200 fallback)', async () => {
    const failingDb = {
      prepare: () => {
        throw new Error('D1 query failure');
      },
    } as unknown as D1Database;

    const headers = await createSignedAuthHeaders();
    const res = await app.request(
      '/resumen/1',
      { method: 'GET', headers },
      { financeDB: failingDb, JWT_SECRET: env.JWT_SECRET },
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Internal Server Error');
  });
});
