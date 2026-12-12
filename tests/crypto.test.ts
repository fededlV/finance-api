import { sign } from 'hono/jwt';
import { describe, expect, it } from 'vitest';
import { AppError } from '../src/middlewares/error.middleware';
import {
  generateRefreshToken,
  hashPassword,
  JWT_AUDIENCE,
  JWT_ISSUER,
  runDummyPasswordCheck,
  sha256Hex,
  signAccessToken,
  timingSafeEqualStrings,
  verifyAccessToken,
  verifyPassword,
} from '../src/utils/crypto';

const TEST_SECRET = '0123456789abcdef0123456789abcdef-test-secret';

describe('Crypto primitives on workerd (T1b)', () => {
  it('hashes and verifies passwords with PBKDF2-SHA256 at 100k iterations', async () => {
    const hash = await hashPassword('MiClaveSegura123!');
    expect(hash).toMatch(/^pbkdf2_sha256\$100000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);

    expect(await verifyPassword('MiClaveSegura123!', hash)).toBe(true);
    expect(await verifyPassword('ClaveIncorrecta!', hash)).toBe(false);
    await expect(runDummyPasswordCheck('cualquier-clave')).resolves.toBeUndefined();
  });

  it('rejects malformed stored hashes and iterations > 100000 without throwing', async () => {
    expect(await verifyPassword('pass', 'not-a-valid-hash')).toBe(false);
    expect(await verifyPassword('pass', 'bcrypt$10$abc$def')).toBe(false);
    expect(await verifyPassword('pass', 'pbkdf2_sha256$200000$AAAA$BBBB')).toBe(false);
    expect(await verifyPassword('pass', 'pbkdf2_sha256$0$AAAA$BBBB')).toBe(false);
    expect(await verifyPassword('pass', 'pbkdf2_sha256$100000$***$***')).toBe(false);
  });

  it('compares strings in constant time and handles different lengths safely', () => {
    expect(timingSafeEqualStrings('abc123', 'abc123')).toBe(true);
    expect(timingSafeEqualStrings('abc123', 'abc124')).toBe(false);
    expect(timingSafeEqualStrings('short', 'much-longer-string')).toBe(false);
  });

  it('generates opaque refresh tokens and deterministic SHA-256 hex digests', async () => {
    const t1 = generateRefreshToken();
    const t2 = generateRefreshToken();
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(40);

    const h1 = await sha256Hex(t1);
    const h2 = await sha256Hex(t1);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('signs and verifies HS256 access tokens and fails closed on invalid secret or claims', async () => {
    const token = await signAccessToken({ id: 42, email: 'user@example.com' }, TEST_SECRET);
    const decoded = await verifyAccessToken(token, TEST_SECRET);
    expect(decoded).toEqual({ id: 42, email: 'user@example.com' });

    // Short or missing secret -> 500
    await expect(signAccessToken({ id: 1, email: 'a@b.com' }, 'short')).rejects.toMatchObject({
      statusCode: 500,
    });
    await expect(verifyAccessToken(token, undefined)).rejects.toMatchObject({
      statusCode: 500,
    });

    // Wrong secret -> 401
    await expect(
      verifyAccessToken(token, 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'),
    ).rejects.toBeInstanceOf(AppError);

    // Missing exp claim -> 401 (hono/jwt skips exp if absent; our guard must reject it)
    const noExpToken = await sign(
      {
        sub: '1',
        email: 'a@b.com',
        type: 'access',
        iss: JWT_ISSUER,
        aud: JWT_AUDIENCE,
        iat: Math.floor(Date.now() / 1000),
      },
      TEST_SECRET,
      'HS256',
    );
    await expect(verifyAccessToken(noExpToken, TEST_SECRET)).rejects.toMatchObject({
      statusCode: 401,
    });

    // Wrong iss/aud -> 401
    const wrongIssToken = await sign(
      {
        sub: '1',
        email: 'a@b.com',
        type: 'access',
        iss: 'other-api',
        aud: JWT_AUDIENCE,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 60,
      },
      TEST_SECRET,
      'HS256',
    );
    await expect(verifyAccessToken(wrongIssToken, TEST_SECRET)).rejects.toMatchObject({
      statusCode: 401,
    });

    // alg: none forged token -> 401
    const algNoneHeader = btoa(JSON.stringify({ alg: 'none', typ: 'JWT' }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const algNonePayload = btoa(
      JSON.stringify({
        sub: '1',
        email: 'a@b.com',
        type: 'access',
        iss: JWT_ISSUER,
        aud: JWT_AUDIENCE,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 60,
      }),
    )
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    await expect(
      verifyAccessToken(`${algNoneHeader}.${algNonePayload}.`, TEST_SECRET),
    ).rejects.toMatchObject({ statusCode: 401 });
  });
});
