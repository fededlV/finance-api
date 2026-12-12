import { SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { sign } from 'hono/jwt';
import { describe, expect, it } from 'vitest';
import { JWT_AUDIENCE, JWT_ISSUER } from '../src/utils/crypto';

const PROTECTED_ROUTES: Array<[string, string]> = [
  ['GET', '/auth/me'],
  ['POST', '/auth/logout-all'],
  ['GET', '/categorias'],
  ['GET', '/periodos'],
  ['GET', '/periodos/actual'],
  ['GET', '/periodos/1'],
  ['POST', '/periodos'],
  ['PATCH', '/periodos/1'],
  ['GET', '/gastos'],
  ['GET', '/gastos/'],
  ['GET', '/gastos/1'],
  ['POST', '/gastos'],
  ['PUT', '/gastos/1'],
  ['PATCH', '/gastos/1'],
  ['DELETE', '/gastos/1'],
  ['GET', '/ingresos'],
  ['GET', '/ingresos/1'],
  ['POST', '/ingresos'],
  ['PATCH', '/ingresos/1'],
  ['DELETE', '/ingresos/1'],
  ['GET', '/ahorros'],
  ['GET', '/ahorros/1'],
  ['POST', '/ahorros'],
  ['PATCH', '/ahorros/1'],
  ['DELETE', '/ahorros/1'],
  ['GET', '/presupuestos'],
  ['POST', '/presupuestos'],
  ['PATCH', '/presupuestos/1'],
  ['DELETE', '/presupuestos/1'],
  ['GET', '/resumen/1'],
  ['GET', '/resumen/1/comparativa'],
  ['GET', '/transacciones/exportar?periodo_id=1'],
];

describe('Deny-by-default requireAuth route protection (S3)', () => {
  it('allows GET /health and HEAD /health without Authorization', async () => {
    const getRes = await SELF.fetch('http://example.com/health');
    expect(getRes.status).toBe(200);

    const headRes = await SELF.fetch('http://example.com/health', { method: 'HEAD' });
    expect(headRes.status).toBe(200);
  });

  it('rejects every protected route with 401 when Authorization is missing', async () => {
    for (const [method, path] of PROTECTED_ROUTES) {
      const res = await SELF.fetch(`http://example.com${path}`, { method });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(await res.json()).toEqual({ error: 'No autorizado.' });
    }
  });

  it('rejects malformed, expired, missing-exp/iat, wrong-iss/aud, wrong-secret, and alg:none tokens with 401', async () => {
    const now = Math.floor(Date.now() / 1000);
    const expired = await sign(
      {
        sub: '1',
        email: 'a@b.com',
        type: 'access',
        iss: JWT_ISSUER,
        aud: JWT_AUDIENCE,
        iat: now - 100,
        exp: now - 10,
      },
      env.JWT_SECRET,
      'HS256',
    );
    const noExp = await sign(
      { sub: '1', email: 'a@b.com', type: 'access', iss: JWT_ISSUER, aud: JWT_AUDIENCE, iat: now },
      env.JWT_SECRET,
      'HS256',
    );
    const noIat = await sign(
      {
        sub: '1',
        email: 'a@b.com',
        type: 'access',
        iss: JWT_ISSUER,
        aud: JWT_AUDIENCE,
        exp: now + 60,
      },
      env.JWT_SECRET,
      'HS256',
    );
    const wrongAud = await sign(
      {
        sub: '1',
        email: 'a@b.com',
        type: 'access',
        iss: JWT_ISSUER,
        aud: 'wrong',
        iat: now,
        exp: now + 60,
      },
      env.JWT_SECRET,
      'HS256',
    );
    const wrongSecret = await sign(
      {
        sub: '1',
        email: 'a@b.com',
        type: 'access',
        iss: JWT_ISSUER,
        aud: JWT_AUDIENCE,
        iat: now,
        exp: now + 60,
      },
      'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',
      'HS256',
    );
    const algNone = `${btoa('{"alg":"none","typ":"JWT"}')}.${btoa(
      JSON.stringify({
        sub: '1',
        email: 'a@b.com',
        type: 'access',
        iss: JWT_ISSUER,
        aud: JWT_AUDIENCE,
        iat: now,
        exp: now + 60,
      }),
    )}.`;

    const badHeaders = [
      'Basic dXNlcjpwYXNz',
      'Bearer ',
      `Bearer ${expired}`,
      `Bearer ${noExp}`,
      `Bearer ${noIat}`,
      `Bearer ${wrongAud}`,
      `Bearer ${wrongSecret}`,
      `Bearer ${algNone}`,
    ];

    for (const auth of badHeaders) {
      const res = await SELF.fetch('http://example.com/periodos', {
        headers: { Authorization: auth },
      });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'No autorizado.' });
    }
  });
});
