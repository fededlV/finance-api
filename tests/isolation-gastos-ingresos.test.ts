import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { registerTestUser } from './helpers/auth';

describe('Multi-user isolation: gastos & ingresos (T3b)', () => {
  it('prevents cross-user reads, writes, deletes, and foreign periodo_id reassignment on gastos & ingresos', async () => {
    const userA = await registerTestUser();
    const userB = await registerTestUser();

    const pARes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: userA.jsonHeaders,
      body: JSON.stringify({ mes: 5, anio: 2026, dinero_inicial: 100000 }),
    });
    const { data: pA } = (await pARes.json()) as { data: { id: number } };

    const pBRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: userB.jsonHeaders,
      body: JSON.stringify({ mes: 5, anio: 2026, dinero_inicial: 100000 }),
    });
    const { data: pB } = (await pBRes.json()) as { data: { id: number } };

    // User A creates gasto & ingreso; User B creates its own gasto
    const gA = (
      (await (
        await SELF.fetch('http://example.com/gastos', {
          method: 'POST',
          headers: userA.jsonHeaders,
          body: JSON.stringify({
            periodo_id: pA.id,
            categoria_id: 1,
            descripcion: 'Gasto A',
            monto: 5000,
            fecha: '2026-05-01',
          }),
        })
      ).json()) as { data: { id: number } }
    ).data;

    const iA = (
      (await (
        await SELF.fetch('http://example.com/ingresos', {
          method: 'POST',
          headers: userA.jsonHeaders,
          body: JSON.stringify({
            periodo_id: pA.id,
            descripcion: 'Ingreso A',
            monto: 8000,
            fecha: '2026-05-01',
          }),
        })
      ).json()) as { data: { id: number } }
    ).data;

    const gB = (
      (await (
        await SELF.fetch('http://example.com/gastos', {
          method: 'POST',
          headers: userB.jsonHeaders,
          body: JSON.stringify({
            periodo_id: pB.id,
            categoria_id: 1,
            descripcion: 'Gasto B',
            monto: 3000,
            fecha: '2026-05-02',
          }),
        })
      ).json()) as { data: { id: number } }
    ).data;

    // List with foreign periodo_id -> 200 { data: [] }
    const gList = await SELF.fetch(`http://example.com/gastos?periodo_id=${pA.id}`, {
      headers: userB.authHeaders,
    });
    expect(gList.status).toBe(200);
    expect(await gList.json()).toEqual({ data: [] });

    const iList = await SELF.fetch(`http://example.com/ingresos?periodo_id=${pA.id}`, {
      headers: userB.authHeaders,
    });
    expect(iList.status).toBe(200);
    expect(await iList.json()).toEqual({ data: [] });

    // POST into foreign period -> 404 Periodo no encontrado.
    const postForeignG = await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: userB.jsonHeaders,
      body: JSON.stringify({
        periodo_id: pA.id,
        categoria_id: 1,
        descripcion: 'Hack',
        monto: 100,
        fecha: '2026-05-02',
      }),
    });
    expect(postForeignG.status).toBe(404);
    expect(await postForeignG.json()).toEqual({ error: 'Periodo no encontrado.' });

    const postForeignI = await SELF.fetch('http://example.com/ingresos', {
      method: 'POST',
      headers: userB.jsonHeaders,
      body: JSON.stringify({
        periodo_id: pA.id,
        descripcion: 'Hack',
        monto: 100,
        fecha: '2026-05-02',
      }),
    });
    expect(postForeignI.status).toBe(404);
    expect(await postForeignI.json()).toEqual({ error: 'Periodo no encontrado.' });

    // Cross-user GET/PUT/PATCH/DELETE on User A's gasto -> 404 Gasto no encontrado.
    for (const [method, body] of [
      ['GET', undefined],
      [
        'PUT',
        { periodo_id: pB.id, categoria_id: 1, descripcion: 'X', monto: 100, fecha: '2026-05-02' },
      ],
      ['PATCH', { descripcion: 'X' }],
      ['DELETE', undefined],
    ] as const) {
      const res = await SELF.fetch(`http://example.com/gastos/${gA.id}`, {
        method,
        headers: body ? userB.jsonHeaders : userB.authHeaders,
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(res.status, `${method} /gastos/${gA.id}`).toBe(404);
      expect(await res.json()).toEqual({ error: 'Gasto no encontrado.' });
    }

    // Atomic periodo_id reassignment: moving User B's gasto into User A's period -> 404 Periodo no encontrado.
    const movePut = await SELF.fetch(`http://example.com/gastos/${gB.id}`, {
      method: 'PUT',
      headers: userB.jsonHeaders,
      body: JSON.stringify({
        periodo_id: pA.id,
        categoria_id: 1,
        descripcion: 'Moved',
        monto: 3000,
        fecha: '2026-05-02',
      }),
    });
    expect(movePut.status).toBe(404);
    expect(await movePut.json()).toEqual({ error: 'Periodo no encontrado.' });

    const movePatch = await SELF.fetch(`http://example.com/gastos/${gB.id}`, {
      method: 'PATCH',
      headers: userB.jsonHeaders,
      body: JSON.stringify({ periodo_id: pA.id }),
    });
    expect(movePatch.status).toBe(404);
    expect(await movePatch.json()).toEqual({ error: 'Periodo no encontrado.' });

    // User B's gasto remains in User B's period
    const verifyGB = await SELF.fetch(`http://example.com/gastos/${gB.id}`, {
      headers: userB.authHeaders,
    });
    expect(((await verifyGB.json()) as { data: { periodo_id: number } }).data.periodo_id).toBe(
      pB.id,
    );

    // Cross-user GET/PATCH/DELETE on User A's ingreso -> 404 Ingreso no encontrado.
    for (const [method, body] of [
      ['GET', undefined],
      ['PATCH', { descripcion: 'X' }],
      ['DELETE', undefined],
    ] as const) {
      const res = await SELF.fetch(`http://example.com/ingresos/${iA.id}`, {
        method,
        headers: body ? userB.jsonHeaders : userB.authHeaders,
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(res.status, `${method} /ingresos/${iA.id}`).toBe(404);
      expect(await res.json()).toEqual({ error: 'Ingreso no encontrado.' });
    }
  });
});
