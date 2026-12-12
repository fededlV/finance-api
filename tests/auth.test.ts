import { SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import app from '../src/index';

const postJson = (path: string, body: unknown, token?: string) =>
  SELF.fetch(`http://example.com${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

describe('Auth lifecycle, refresh rotation, rate limiting & owner backfill (S1, S2, S5)', () => {
  it('registers, rejects duplicate email (any case + concurrent), logs in, reads /me, logs out, and logs out all (S1)', async () => {
    const reg = await postJson('/auth/register', {
      email: 'Alice@Example.com',
      password: 'Password123!',
      nombre: 'Alice',
    });
    expect(reg.status).toBe(201);
    const regBody = (await reg.json()) as {
      data: {
        usuario: { id: number; email: string; nombre: string; password_hash?: string };
        access_token: string;
        refresh_token: string;
        expires_in: number;
      };
    };
    expect(regBody.data.usuario.email).toBe('alice@example.com');
    expect(regBody.data.usuario.password_hash).toBeUndefined();
    expect(regBody.data.expires_in).toBe(900);

    // Stored password hash uses PBKDF2 100k; refresh token is stored hashed, not plaintext
    const dbUser = await env.financeDB
      .prepare('SELECT password_hash FROM usuarios WHERE id = ?')
      .bind(regBody.data.usuario.id)
      .first<{ password_hash: string }>();
    expect(dbUser?.password_hash).toMatch(/^pbkdf2_sha256\$100000\$/);

    const dbToken = await env.financeDB
      .prepare('SELECT token_hash FROM refresh_tokens WHERE usuario_id = ?')
      .bind(regBody.data.usuario.id)
      .first<{ token_hash: string }>();
    expect(dbToken?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(dbToken?.token_hash).not.toBe(regBody.data.refresh_token);

    // Duplicate email (different case) -> 409
    const dup = await postJson('/auth/register', {
      email: 'ALICE@example.com',
      password: 'Password123!',
      nombre: 'Alice 2',
    });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: 'El email ya esta registrado.' });

    // Concurrent duplicate sign-up -> one 201, one 409
    const [r1, r2] = await Promise.all([
      postJson('/auth/register', {
        email: 'race@example.com',
        password: 'Password123!',
        nombre: 'R1',
      }),
      postJson('/auth/register', {
        email: 'race@example.com',
        password: 'Password123!',
        nombre: 'R2',
      }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);

    // Login: wrong password & unknown email return identical 401
    const badPass = await postJson('/auth/login', {
      email: 'alice@example.com',
      password: 'WrongPassword!',
    });
    const badUser = await postJson('/auth/login', {
      email: 'nobody@example.com',
      password: 'Password123!',
    });
    expect(badPass.status).toBe(401);
    expect(badUser.status).toBe(401);
    expect(await badPass.json()).toEqual({ error: 'Credenciales invalidas.' });
    expect(await badUser.json()).toEqual({ error: 'Credenciales invalidas.' });

    // Valid login & /auth/me
    const login = await postJson('/auth/login', {
      email: 'alice@example.com',
      password: 'Password123!',
    });
    expect(login.status).toBe(200);
    const loginBody = (await login.json()) as {
      data: { access_token: string; refresh_token: string };
    };

    const me = await SELF.fetch('http://example.com/auth/me', {
      headers: { Authorization: `Bearer ${loginBody.data.access_token}` },
    });
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as { data: { email: string; nombre: string } };
    expect(meBody.data.email).toBe('alice@example.com');

    // Logout revokes submitted token
    const lo = await postJson('/auth/logout', { refresh_token: loginBody.data.refresh_token });
    expect(lo.status).toBe(200);
    expect(
      (await postJson('/auth/refresh', { refresh_token: loginBody.data.refresh_token })).status,
    ).toBe(401);

    // Logout-all revokes all remaining sessions (including initial register token)
    const loAll = await postJson('/auth/logout-all', {}, loginBody.data.access_token);
    expect(loAll.status).toBe(200);
    expect(
      (await postJson('/auth/refresh', { refresh_token: regBody.data.refresh_token })).status,
    ).toBe(401);
  });

  it('returns 429 with Retry-After when AUTH_RATE_LIMITER denies register, login, or refresh (S1)', async () => {
    const mockEnv = {
      ...env,
      AUTH_RATE_LIMITER: { limit: async () => ({ success: false }) } as unknown as RateLimit,
    };

    const cases: Array<[string, Record<string, string>]> = [
      ['/auth/register', { email: 'rl@example.com', password: 'Password123!', nombre: 'RL' }],
      ['/auth/login', { email: 'rl@example.com', password: 'Password123!' }],
      ['/auth/refresh', { refresh_token: 'some-refresh-token' }],
    ];

    for (const [path, payload] of cases) {
      const res = await app.request(
        path,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        mockEnv,
      );
      expect(res.status).toBe(429);
      expect(res.headers.get('Retry-After')).toBe('60');
      expect(await res.json()).toEqual({
        error: 'Demasiadas solicitudes. Intenta nuevamente en un minuto.',
      });
    }
  });

  it('rotates refresh tokens, tolerates concurrent race within 10s grace, revokes family on >=10s replay, and enforces 90d cap (S2)', async () => {
    const reg = await postJson('/auth/register', {
      email: 'rot@example.com',
      password: 'Password123!',
      nombre: 'Rot',
    });
    const { refresh_token: rt1 } = ((await reg.json()) as { data: { refresh_token: string } }).data;

    // Concurrent refresh race: exactly one 200 and one 401, and rt2 survives (10s grace window)
    const [c1, c2] = await Promise.all([
      postJson('/auth/refresh', { refresh_token: rt1 }),
      postJson('/auth/refresh', { refresh_token: rt1 }),
    ]);
    expect([c1.status, c2.status].sort()).toEqual([200, 401]);
    const winner = c1.status === 200 ? c1 : c2;
    const { refresh_token: rt2 } = ((await winner.json()) as { data: { refresh_token: string } })
      .data;
    expect(rt2).not.toBe(rt1);

    // rt2 still works after concurrent race -> produces rt3
    const r3 = await postJson('/auth/refresh', { refresh_token: rt2 });
    expect(r3.status).toBe(200);
    const { refresh_token: rt3 } = ((await r3.json()) as { data: { refresh_token: string } }).data;

    // Backdate rt1 revocado_en to -15s (>=10s) and replay -> 401 AND kills entire family (rt3 fails)
    await env.financeDB
      .prepare(
        `UPDATE refresh_tokens SET revocado_en = datetime('now', '-15 seconds') WHERE revocado_en IS NOT NULL`,
      )
      .run();
    expect((await postJson('/auth/refresh', { refresh_token: rt1 })).status).toBe(401);
    expect((await postJson('/auth/refresh', { refresh_token: rt3 })).status).toBe(401);

    // 90-day absolute family lifetime cap
    const login = await postJson('/auth/login', {
      email: 'rot@example.com',
      password: 'Password123!',
    });
    const { refresh_token: rtOld } = ((await login.json()) as { data: { refresh_token: string } })
      .data;
    await env.financeDB
      .prepare(
        `UPDATE refresh_tokens SET familia_creado_en = datetime('now', '-91 days') WHERE revocado_en IS NULL`,
      )
      .run();
    expect((await postJson('/auth/refresh', { refresh_token: rtOld })).status).toBe(401);
  });

  it('protects OWNER_EMAIL backfill with OWNER_CLAIM_TOKEN and claims legacy NULL-owner periods atomically (S5)', async () => {
    await env.financeDB
      .prepare(
        `INSERT INTO periodos (id, usuario_id, mes, anio, dinero_inicial) VALUES (50, NULL, 3, 2026, 250000)`,
      )
      .run();

    // Non-owner cannot claim legacy periods
    const other = await postJson('/auth/register', {
      email: 'other@example.com',
      password: 'Password123!',
      nombre: 'Other',
    });
    expect(other.status).toBe(201);
    const legacyBefore = await env.financeDB
      .prepare('SELECT usuario_id FROM periodos WHERE id = 50')
      .first<{ usuario_id: number | null }>();
    expect(legacyBefore?.usuario_id).toBeNull();

    // Owner email without or with wrong claim_token -> 403 (no user created, no backfill)
    const noToken = await postJson('/auth/register', {
      email: 'owner-reserved@example.com',
      password: 'Password123!',
      nombre: 'Attacker',
    });
    expect(noToken.status).toBe(403);
    expect(await noToken.json()).toEqual({ error: 'Token de reclamacion invalido.' });

    const badToken = await postJson('/auth/register', {
      email: 'OWNER-RESERVED@example.com',
      password: 'Password123!',
      nombre: 'Attacker',
      claim_token: 'wrong-token',
    });
    expect(badToken.status).toBe(403);
    const ownerRowBefore = await env.financeDB
      .prepare('SELECT id FROM usuarios WHERE email = ?')
      .bind('owner-reserved@example.com')
      .first();
    expect(ownerRowBefore).toBeNull();

    // Owner email with valid claim_token -> 201 and claims legacy period atomically
    const ownerRes = await postJson('/auth/register', {
      email: 'Owner-Reserved@Example.com',
      password: 'Password123!',
      nombre: 'Owner',
      claim_token: 'owner-claim-secret-token-2026',
    });
    expect(ownerRes.status).toBe(201);
    const ownerBody = (await ownerRes.json()) as {
      data: { usuario: { id: number }; access_token: string };
    };
    const ownerId = ownerBody.data.usuario.id;

    const legacyAfter = await env.financeDB
      .prepare('SELECT usuario_id FROM periodos WHERE id = 50')
      .first<{ usuario_id: number | null }>();
    expect(legacyAfter?.usuario_id).toBe(ownerId);

    // 403 still takes precedence over 409 when owner already exists and claim_token is wrong
    const retryBadToken = await postJson('/auth/register', {
      email: 'owner-reserved@example.com',
      password: 'Password123!',
      nombre: 'Attacker',
      claim_token: 'wrong-token',
    });
    expect(retryBadToken.status).toBe(403);

    // Claimed legacy data is immediately visible via GET /periodos and GET /resumen/50
    const ownerAuth = { Authorization: `Bearer ${ownerBody.data.access_token}` };
    const periodosRes = await SELF.fetch('http://example.com/periodos', { headers: ownerAuth });
    expect(periodosRes.status).toBe(200);
    expect(
      ((await periodosRes.json()) as { data: Array<{ id: number }> }).data.map((p) => p.id),
    ).toEqual([50]);

    const resumenRes = await SELF.fetch('http://example.com/resumen/50', { headers: ownerAuth });
    expect(resumenRes.status).toBe(200);
    expect(((await resumenRes.json()) as { total_ingresado: number }).total_ingresado).toBe(250000);
  });
});
