import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { registerTestUser } from './helpers/auth';

describe('Multi-user isolation: periodos, resumen, comparativa & exportar (T3a)', () => {
  it('allows same (mes, anio) per user and isolates periodos, resumen, comparativa, and export', async () => {
    const userA = await registerTestUser();
    const userB = await registerTestUser();

    // User A creates April & May 2026; User B creates only May 2026
    const aAprRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: userA.jsonHeaders,
      body: JSON.stringify({ mes: 4, anio: 2026, dinero_inicial: 300000 }),
    });
    expect(aAprRes.status).toBe(201);
    const { data: aApr } = (await aAprRes.json()) as { data: { id: number } };

    const aMayRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: userA.jsonHeaders,
      body: JSON.stringify({ mes: 5, anio: 2026, dinero_inicial: 400000 }),
    });
    expect(aMayRes.status).toBe(201);
    const { data: aMay } = (await aMayRes.json()) as { data: { id: number } };

    const bMayRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: userB.jsonHeaders,
      body: JSON.stringify({ mes: 5, anio: 2026, dinero_inicial: 100000 }),
    });
    expect(bMayRes.status).toBe(201);
    const { data: bMay } = (await bMayRes.json()) as { data: { id: number } };

    // Add gasto in User A's April period
    await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: userA.jsonHeaders,
      body: JSON.stringify({
        periodo_id: aApr.id,
        categoria_id: 1,
        descripcion: 'Gasto A Abril',
        monto: 50000,
        fecha: '2026-04-10',
      }),
    });

    // User B lists only its own periods
    const bList = await SELF.fetch('http://example.com/periodos', { headers: userB.authHeaders });
    const bPeriods = ((await bList.json()) as { data: Array<{ id: number }> }).data;
    expect(bPeriods.map((p) => p.id)).toEqual([bMay.id]);

    // User B cannot GET/PATCH User A's period, resumen, comparativa, or export -> 404 Periodo no encontrado.
    const crossChecks: Array<[string, RequestInit]> = [
      [`/periodos/${aMay.id}`, { method: 'GET', headers: userB.authHeaders }],
      [
        `/periodos/${aMay.id}`,
        {
          method: 'PATCH',
          headers: userB.jsonHeaders,
          body: JSON.stringify({ dinero_inicial: 1 }),
        },
      ],
      [`/resumen/${aMay.id}`, { method: 'GET', headers: userB.authHeaders }],
      [`/resumen/${aMay.id}/comparativa`, { method: 'GET', headers: userB.authHeaders }],
      [
        `/transacciones/exportar?periodo_id=${aMay.id}`,
        { method: 'GET', headers: userB.authHeaders },
      ],
    ];

    for (const [path, init] of crossChecks) {
      const res = await SELF.fetch(`http://example.com${path}`, init);
      expect(res.status, path).toBe(404);
      expect(await res.json()).toEqual({ error: 'Periodo no encontrado.' });
    }

    // B3: User B's comparativa for May MUST NOT leak User A's April period
    const compRes = await SELF.fetch(`http://example.com/resumen/${bMay.id}/comparativa`, {
      headers: userB.authHeaders,
    });
    expect(compRes.status).toBe(200);
    const comp = (await compRes.json()) as {
      periodo_anterior: { id: number; total_gastado: number; total_ahorrado_ars: number };
    };
    expect(comp.periodo_anterior.id).toBe(0);
    expect(comp.periodo_anterior.total_gastado).toBe(0);
    expect(comp.periodo_anterior.total_ahorrado_ars).toBe(0);
  });

  it('scopes GET /periodos/actual rollover strictly to the authenticated user (B3)', async () => {
    const userA = await registerTestUser();
    const userB = await registerTestUser();

    // User A creates a historical period with dinero_inicial = 999999
    await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: userA.jsonHeaders,
      body: JSON.stringify({ mes: 1, anio: 2025, dinero_inicial: 999999 }),
    });

    // User B calls /periodos/actual with no prior periods -> dinero_inicial must be 0 (not 999999)
    const bActualRes = await SELF.fetch('http://example.com/periodos/actual', {
      headers: userB.authHeaders,
    });
    expect(bActualRes.status).toBe(200);
    const bActual = ((await bActualRes.json()) as { data: { dinero_inicial: number } }).data;
    expect(bActual.dinero_inicial).toBe(0);
  });
});
