import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { registerTestUser } from './helpers/auth';

describe('Multi-user isolation: ahorros & presupuestos (T3c)', () => {
  it('prevents cross-user reads, writes, moves, and deletes on ahorros & presupuestos', async () => {
    const userA = await registerTestUser();
    const userB = await registerTestUser();

    const pA = (
      (await (
        await SELF.fetch('http://example.com/periodos', {
          method: 'POST',
          headers: userA.jsonHeaders,
          body: JSON.stringify({ mes: 5, anio: 2026, dinero_inicial: 100000 }),
        })
      ).json()) as { data: { id: number } }
    ).data;

    const pB = (
      (await (
        await SELF.fetch('http://example.com/periodos', {
          method: 'POST',
          headers: userB.jsonHeaders,
          body: JSON.stringify({ mes: 5, anio: 2026, dinero_inicial: 100000 }),
        })
      ).json()) as { data: { id: number } }
    ).data;

    const aA = (
      (await (
        await SELF.fetch('http://example.com/ahorros', {
          method: 'POST',
          headers: userA.jsonHeaders,
          body: JSON.stringify({
            periodo_id: pA.id,
            descripcion: 'Ahorro A',
            monto: 10000,
            moneda: 'ARS',
            fecha: '2026-05-01',
          }),
        })
      ).json()) as { data: { id: number } }
    ).data;

    const aB = (
      (await (
        await SELF.fetch('http://example.com/ahorros', {
          method: 'POST',
          headers: userB.jsonHeaders,
          body: JSON.stringify({
            periodo_id: pB.id,
            descripcion: 'Ahorro B',
            monto: 5000,
            moneda: 'ARS',
            fecha: '2026-05-02',
          }),
        })
      ).json()) as { data: { id: number } }
    ).data;

    const prA = (
      (await (
        await SELF.fetch('http://example.com/presupuestos', {
          method: 'POST',
          headers: userA.jsonHeaders,
          body: JSON.stringify({ periodo_id: pA.id, categoria_id: 1, monto_limite: 50000 }),
        })
      ).json()) as { data: { id: number } }
    ).data;

    // List with foreign periodo_id -> 200 { data: [] }
    expect(
      await (
        await SELF.fetch(`http://example.com/ahorros?periodo_id=${pA.id}`, {
          headers: userB.authHeaders,
        })
      ).json(),
    ).toEqual({ data: [] });

    expect(
      await (
        await SELF.fetch(`http://example.com/presupuestos?periodo_id=${pA.id}`, {
          headers: userB.authHeaders,
        })
      ).json(),
    ).toEqual({ data: [] });

    // POST into foreign period -> 404 Periodo no encontrado.
    const postForeignA = await SELF.fetch('http://example.com/ahorros', {
      method: 'POST',
      headers: userB.jsonHeaders,
      body: JSON.stringify({
        periodo_id: pA.id,
        descripcion: 'Hack',
        monto: 100,
        moneda: 'ARS',
        fecha: '2026-05-02',
      }),
    });
    expect(postForeignA.status).toBe(404);
    expect(await postForeignA.json()).toEqual({ error: 'Periodo no encontrado.' });

    const postForeignPr = await SELF.fetch('http://example.com/presupuestos', {
      method: 'POST',
      headers: userB.jsonHeaders,
      body: JSON.stringify({ periodo_id: pA.id, categoria_id: 2, monto_limite: 10000 }),
    });
    expect(postForeignPr.status).toBe(404);
    expect(await postForeignPr.json()).toEqual({ error: 'Periodo no encontrado.' });

    // Cross-user GET/PATCH/DELETE on User A's ahorro -> 404 Ahorro no encontrado.
    for (const [method, body] of [
      ['GET', undefined],
      ['PATCH', { descripcion: 'X' }],
      ['DELETE', undefined],
    ] as const) {
      const res = await SELF.fetch(`http://example.com/ahorros/${aA.id}`, {
        method,
        headers: body ? userB.jsonHeaders : userB.authHeaders,
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Ahorro no encontrado.' });
    }

    // Moving User B's ahorro into User A's period -> 404 Periodo no encontrado.
    const moveA = await SELF.fetch(`http://example.com/ahorros/${aB.id}`, {
      method: 'PATCH',
      headers: userB.jsonHeaders,
      body: JSON.stringify({ periodo_id: pA.id }),
    });
    expect(moveA.status).toBe(404);
    expect(await moveA.json()).toEqual({ error: 'Periodo no encontrado.' });

    // Cross-user PATCH/DELETE on User A's presupuesto -> 404 Presupuesto no encontrado.
    for (const [method, body] of [
      ['PATCH', { monto_limite: 99999 }],
      ['DELETE', undefined],
    ] as const) {
      const res = await SELF.fetch(`http://example.com/presupuestos/${prA.id}`, {
        method,
        headers: body ? userB.jsonHeaders : userB.authHeaders,
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Presupuesto no encontrado.' });
    }
  });
});
