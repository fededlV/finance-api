import { sign, verify } from 'hono/jwt';
import { AppError } from '../middlewares/error.middleware';
import type { AuthUser } from '../types/env';

export const ACCESS_TOKEN_TTL_SECONDS = 900;
export const JWT_ISSUER = 'finance-api';
export const JWT_AUDIENCE = 'finance-app';

const PBKDF2_PREFIX = 'pbkdf2_sha256';
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_SALT_BYTES = 16;
const PBKDF2_HASH_BYTES = 32;
const MIN_JWT_SECRET_LENGTH = 32;

const encoder = new TextEncoder();

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (input: string): Uint8Array | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  try {
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
};

export const timingSafeEqualBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  return crypto.subtle.timingSafeEqual(a, b);
};

export const timingSafeEqualStrings = (a: string, b: string): boolean => {
  return timingSafeEqualBytes(encoder.encode(a), encoder.encode(b));
};

const derivePbkdf2 = async (
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> => {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    PBKDF2_HASH_BYTES * 8,
  );

  return new Uint8Array(derivedBits);
};

export const hashPassword = async (password: string): Promise<string> => {
  const salt = crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(derived)}`;
};

export const verifyPassword = async (password: string, storedHash: string): Promise<boolean> => {
  const parts = storedHash.split('$');
  if (parts.length !== 4) {
    return false;
  }

  const [prefix, iterStr, saltB64, hashB64] = parts;
  if (prefix !== PBKDF2_PREFIX || !/^\d+$/.test(iterStr)) {
    return false;
  }

  const iterations = Number(iterStr);
  if (!Number.isInteger(iterations) || iterations <= 0 || iterations > PBKDF2_ITERATIONS) {
    return false;
  }

  const salt = fromBase64Url(saltB64);
  const expectedHash = fromBase64Url(hashB64);
  if (!salt || !expectedHash || salt.byteLength === 0 || expectedHash.byteLength === 0) {
    return false;
  }

  const derived = await derivePbkdf2(password, salt, iterations);
  return timingSafeEqualBytes(derived, expectedHash);
};

const DUMMY_SALT = new Uint8Array(PBKDF2_SALT_BYTES).fill(0x5a);

export const runDummyPasswordCheck = async (password: string): Promise<void> => {
  await derivePbkdf2(password, DUMMY_SALT, PBKDF2_ITERATIONS);
};

export const generateRefreshToken = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return toBase64Url(bytes);
};

export const sha256Hex = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
};

const requireJwtSecret = (secret: string | undefined): string => {
  if (!secret || secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new AppError('Configuracion de autenticacion invalida.', 500);
  }
  return secret;
};

export const signAccessToken = async (
  user: AuthUser,
  secret: string | undefined,
): Promise<string> => {
  const validSecret = requireJwtSecret(secret);
  const now = Math.floor(Date.now() / 1000);

  return sign(
    {
      sub: String(user.id),
      email: user.email,
      type: 'access',
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
      iat: now,
      exp: now + ACCESS_TOKEN_TTL_SECONDS,
    },
    validSecret,
    'HS256',
  );
};

export const verifyAccessToken = async (
  token: string,
  secret: string | undefined,
): Promise<AuthUser> => {
  const validSecret = requireJwtSecret(secret);

  let payload: Record<string, unknown>;
  try {
    payload = (await verify(token, validSecret, {
      alg: 'HS256',
      iss: JWT_ISSUER,
      aud: JWT_AUDIENCE,
    })) as Record<string, unknown>;
  } catch {
    throw new AppError('No autorizado.', 401);
  }

  if (
    typeof payload.exp !== 'number' ||
    typeof payload.iat !== 'number' ||
    payload.type !== 'access' ||
    typeof payload.sub !== 'string' ||
    typeof payload.email !== 'string'
  ) {
    throw new AppError('No autorizado.', 401);
  }

  const userId = Number(payload.sub);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new AppError('No autorizado.', 401);
  }

  return { id: userId, email: payload.email };
};
