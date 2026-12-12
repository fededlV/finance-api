import { SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import app from '../src/index';
import { createSignedAuthHeaders, registerTestUser } from './helpers/auth';

const assertSecurityHeaders = (res: Response) => {
  expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(res.headers.get('X-Frame-Options')).toBe('DENY');
  expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
};

describe('CORS allowlist, preflight & security headers (S6)', () => {
  it('allows exact configured Origin on preflight OPTIONS without 401 and blocks disallowed Origins', async () => {
    const allowedPreflight = await SELF.fetch('http://example.com/gastos', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://app.misfinanzas.com',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://app.misfinanzas.com',
    );
    expect(allowedPreflight.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(allowedPreflight.headers.get('Vary')).toContain('Origin');
    assertSecurityHeaders(allowedPreflight);

    const evilPreflight = await SELF.fetch('http://example.com/gastos', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example.com',
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(evilPreflight.status).toBe(204);
    expect(evilPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();
    assertSecurityHeaders(evilPreflight);
  });

  it('blocks disallowed Origins on normal requests, denies all browser origins when ALLOWED_ORIGINS is empty, and allows native no-Origin requests', async () => {
    const evilGet = await SELF.fetch('http://example.com/health', {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(evilGet.status).toBe(200);
    expect(evilGet.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(evilGet.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    assertSecurityHeaders(evilGet);

    const emptyAllowlistRes = await app.request(
      '/health',
      { headers: { Origin: 'https://app.misfinanzas.com' } },
      { ...env, ALLOWED_ORIGINS: '' },
    );
    expect(emptyAllowlistRes.status).toBe(200);
    expect(emptyAllowlistRes.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const nativeGet = await SELF.fetch('http://example.com/health');
    expect(nativeGet.status).toBe(200);
    expect(nativeGet.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(nativeGet.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    assertSecurityHeaders(nativeGet);
  });

  it('sets security headers on 404 and 500 responses and Cache-Control: no-store on auth, resumen, and export', async () => {
    const user = await registerTestUser();

    // 404 response
    const notFoundRes = await SELF.fetch('http://example.com/ruta-desconocida', {
      headers: user.authHeaders,
    });
    expect(notFoundRes.status).toBe(404);
    assertSecurityHeaders(notFoundRes);

    // 500 response
    const failingDb = {
      prepare: () => {
        throw new Error('D1 boom');
      },
    } as unknown as D1Database;
    const headers = await createSignedAuthHeaders(user.userId, user.email);
    const errRes = await app.request(
      '/resumen/1',
      { method: 'GET', headers },
      { ...env, financeDB: failingDb },
    );
    expect(errRes.status).toBe(500);
    assertSecurityHeaders(errRes);
    expect(errRes.headers.get('Cache-Control')).toBe('no-store');

    // Cache-Control: no-store on /auth/me, /resumen/:id, and /transacciones/exportar
    const meRes = await SELF.fetch('http://example.com/auth/me', { headers: user.authHeaders });
    expect(meRes.status).toBe(200);
    expect(meRes.headers.get('Cache-Control')).toBe('no-store');

    const periodRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: user.jsonHeaders,
      body: JSON.stringify({ mes: 6, anio: 2026, dinero_inicial: 10000 }),
    });
    const { data: periodo } = (await periodRes.json()) as { data: { id: number } };

    const resumenRes = await SELF.fetch(`http://example.com/resumen/${periodo.id}`, {
      headers: user.authHeaders,
    });
    expect(resumenRes.status).toBe(200);
    expect(resumenRes.headers.get('Cache-Control')).toBe('no-store');

    const exportRes = await SELF.fetch(
      `http://example.com/transacciones/exportar?periodo_id=${periodo.id}`,
      { headers: user.authHeaders },
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('Cache-Control')).toBe('no-store');
  });
});
