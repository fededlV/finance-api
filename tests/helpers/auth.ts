import { SELF } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { signAccessToken } from '../../src/utils/crypto';

export interface TestAuthContext {
  userId: number;
  email: string;
  accessToken: string;
  refreshToken: string;
  authHeaders: Record<string, string>;
  jsonHeaders: Record<string, string>;
}

let counter = 0;

export const registerTestUser = async (overrides?: {
  email?: string;
  password?: string;
  nombre?: string;
}): Promise<TestAuthContext> => {
  counter += 1;
  const email = overrides?.email ?? `user-${counter}@example.com`;
  const password = overrides?.password ?? 'Password123!';
  const nombre = overrides?.nombre ?? `User ${counter}`;

  const res = await SELF.fetch('http://example.com/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, nombre }),
  });

  if (res.status !== 201) {
    throw new Error(`registerTestUser failed with status ${res.status}`);
  }

  const body = (await res.json()) as {
    data: {
      usuario: { id: number; email: string };
      access_token: string;
      refresh_token: string;
    };
  };

  return {
    userId: body.data.usuario.id,
    email: body.data.usuario.email,
    accessToken: body.data.access_token,
    refreshToken: body.data.refresh_token,
    authHeaders: { Authorization: `Bearer ${body.data.access_token}` },
    jsonHeaders: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${body.data.access_token}`,
    },
  };
};

export const createSignedAuthHeaders = async (
  userId = 1,
  email = 'signed@example.com',
): Promise<Record<string, string>> => {
  const token = await signAccessToken({ id: userId, email }, env.JWT_SECRET);
  return { Authorization: `Bearer ${token}` };
};
