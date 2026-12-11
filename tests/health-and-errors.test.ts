import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

describe('Health & Error Contract', () => {
  it('GET /health returns 200 ok', async () => {
    const res = await SELF.fetch('http://example.com/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe('ok');
  });

  it('returns 400 on invalid numeric :id param', async () => {
    const res = await SELF.fetch('http://example.com/gastos/not-a-number', {
      method: 'DELETE',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(typeof body.error).toBe('string');
  });

  it('returns 422 with Zod flatten details on invalid POST payload', async () => {
    const res = await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        periodo_id: 1,
        categoria_id: 1,
        descripcion: '',
        monto: -100,
        fecha: 'invalid-date',
      }),
    });

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string; details?: unknown };
    expect(typeof body.error).toBe('string');
    expect(body.details).toBeDefined();
  });

  it('returns 404 for unknown route', async () => {
    const res = await SELF.fetch('http://example.com/ruta-inexistente');
    expect(res.status).toBe(404);
  });

  it('returns 409 when creating duplicate budget for same (periodo_id, categoria_id)', async () => {
    const periodRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mes: 5, anio: 2026, dinero_inicial: 100000 }),
    });
    expect(periodRes.status).toBe(201);
    const { data: periodo } = (await periodRes.json()) as { data: { id: number } };

    const firstBudget = await SELF.fetch('http://example.com/presupuestos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ periodo_id: periodo.id, categoria_id: 1, monto_limite: 50000 }),
    });
    expect(firstBudget.status).toBe(201);

    const dupBudget = await SELF.fetch('http://example.com/presupuestos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ periodo_id: periodo.id, categoria_id: 1, monto_limite: 80000 }),
    });
    expect(dupBudget.status).toBe(409);
  });
});
