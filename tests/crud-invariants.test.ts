import { SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { registerTestUser } from './helpers/auth';

describe('CRUD, Integer Cents, Cascade & Export Invariants', () => {
  it('rejects float amounts with 422 (integer cents invariant)', async () => {
    const { jsonHeaders } = await registerTestUser();
    const periodRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ mes: 9, anio: 2026, dinero_inicial: 50000 }),
    });
    const { data: periodo } = (await periodRes.json()) as { data: { id: number } };

    const floatRes = await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        categoria_id: 1,
        descripcion: 'Float inválido',
        monto: 125.5,
        fecha: '2026-09-01',
      }),
    });

    const zeroRes = await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        categoria_id: 1,
        descripcion: 'Cero inválido',
        monto: 0,
        fecha: '2026-09-01',
      }),
    });

    expect(floatRes.status).toBe(422);
    expect(zeroRes.status).toBe(422);
  });

  it('cascades period deletion to child gastos, ingresos, ahorros, and presupuestos', async () => {
    const { authHeaders, jsonHeaders } = await registerTestUser();
    const periodRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ mes: 10, anio: 2026, dinero_inicial: 100000 }),
    });
    const { data: periodo } = (await periodRes.json()) as { data: { id: number } };

    const gastoRes = await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        categoria_id: 1,
        descripcion: 'Gasto cascada',
        monto: 1000,
        fecha: '2026-10-01',
      }),
    });
    expect(gastoRes.status).toBe(201);

    const ingresoRes = await SELF.fetch('http://example.com/ingresos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        descripcion: 'Ingreso cascada',
        monto: 5000,
        fecha: '2026-10-01',
      }),
    });
    expect(ingresoRes.status).toBe(201);

    const ahorroRes = await SELF.fetch('http://example.com/ahorros', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        descripcion: 'Ahorro cascada',
        monto: 2000,
        moneda: 'ARS',
        fecha: '2026-10-01',
      }),
    });
    expect(ahorroRes.status).toBe(201);

    const presupuestoRes = await SELF.fetch('http://example.com/presupuestos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        categoria_id: 1,
        monto_limite: 10000,
      }),
    });
    expect(presupuestoRes.status).toBe(201);

    await env.financeDB.prepare('DELETE FROM periodos WHERE id = ?').bind(periodo.id).run();

    const [gastosRes, ingresosRes, ahorrosRes, presupuestosRes] = await Promise.all([
      SELF.fetch(`http://example.com/gastos?periodo_id=${periodo.id}`, { headers: authHeaders }),
      SELF.fetch(`http://example.com/ingresos?periodo_id=${periodo.id}`, { headers: authHeaders }),
      SELF.fetch(`http://example.com/ahorros?periodo_id=${periodo.id}`, { headers: authHeaders }),
      SELF.fetch(`http://example.com/presupuestos?periodo_id=${periodo.id}`, {
        headers: authHeaders,
      }),
    ]);

    expect(((await gastosRes.json()) as { data: unknown[] }).data).toHaveLength(0);
    expect(((await ingresosRes.json()) as { data: unknown[] }).data).toHaveLength(0);
    expect(((await ahorrosRes.json()) as { data: unknown[] }).data).toHaveLength(0);
    expect(((await presupuestosRes.json()) as { data: unknown[] }).data).toHaveLength(0);
  });

  it('exports period transactions as a valid XLSX archive (PK header)', async () => {
    const { authHeaders, jsonHeaders } = await registerTestUser();
    const periodRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ mes: 11, anio: 2026, dinero_inicial: 100000 }),
    });
    const { data: periodo } = (await periodRes.json()) as { data: { id: number } };

    const exportRes = await SELF.fetch(
      `http://example.com/transacciones/exportar?periodo_id=${periodo.id}`,
      { headers: authHeaders },
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('content-type')).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );

    const bytes = new Uint8Array(await exportRes.arrayBuffer());
    // XLSX is a ZIP container starting with 'PK' (0x50, 0x4B)
    expect(bytes.length).toBeGreaterThan(100);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });
});
