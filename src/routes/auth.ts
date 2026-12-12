import { Hono } from 'hono';
import type { Context } from 'hono';
import { AppError } from '../middlewares/error.middleware';
import { validateBody } from '../middlewares/validate.middleware';
import { loginSchema, refreshTokenSchema, registerSchema } from '../schemas/auth.schema';
import type { LoginInput, RefreshTokenInput, RegisterInput } from '../schemas/auth.schema';
import {
  getUsuarioPublicoById,
  loginUser,
  logoutAllSessions,
  logoutSession,
  refreshSession,
  registerUser,
} from '../services/auth.service';
import type { AppVariables, AuthUser, Env } from '../types/env';
import { verifyAccessToken } from '../utils/crypto';

export const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const enforceRateLimit = async (
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
  path: string,
): Promise<void> => {
  if (!c.env.AUTH_RATE_LIMITER) {
    return;
  }
  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const { success } = await c.env.AUTH_RATE_LIMITER.limit({ key: `${path}:${ip}` });
  if (!success) {
    c.header('Retry-After', '60');
    throw new AppError('Demasiadas solicitudes. Intenta nuevamente en un minuto.', 429);
  }
};

const resolveAuthUser = async (
  c: Context<{ Bindings: Env; Variables: AppVariables }>,
): Promise<AuthUser> => {
  const existing = c.get('authUser');
  if (existing) {
    return existing;
  }
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError('No autorizado.', 401);
  }
  return verifyAccessToken(authHeader.slice('Bearer '.length).trim(), c.env.JWT_SECRET);
};

authRoutes.post('/register', validateBody(registerSchema), async (c) => {
  await enforceRateLimit(c, '/auth/register');
  const body = c.get('validatedBody') as RegisterInput;
  const data = await registerUser(c.env.financeDB, body, {
    jwtSecret: c.env.JWT_SECRET,
    ownerEmail: c.env.OWNER_EMAIL,
    ownerClaimToken: c.env.OWNER_CLAIM_TOKEN,
  });
  return c.json({ data }, 201);
});

authRoutes.post('/login', validateBody(loginSchema), async (c) => {
  await enforceRateLimit(c, '/auth/login');
  const body = c.get('validatedBody') as LoginInput;
  const data = await loginUser(c.env.financeDB, body, c.env.JWT_SECRET);
  return c.json({ data }, 200);
});

authRoutes.post('/refresh', validateBody(refreshTokenSchema), async (c) => {
  await enforceRateLimit(c, '/auth/refresh');
  const body = c.get('validatedBody') as RefreshTokenInput;
  const data = await refreshSession(c.env.financeDB, body.refresh_token, c.env.JWT_SECRET);
  return c.json({ data }, 200);
});

authRoutes.post('/logout', validateBody(refreshTokenSchema), async (c) => {
  const body = c.get('validatedBody') as RefreshTokenInput;
  await logoutSession(c.env.financeDB, body.refresh_token);
  return c.json({ data: { ok: true } }, 200);
});

authRoutes.post('/logout-all', async (c) => {
  const authUser = await resolveAuthUser(c);
  await logoutAllSessions(c.env.financeDB, authUser.id);
  return c.json({ data: { ok: true } }, 200);
});

authRoutes.get('/me', async (c) => {
  const authUser = await resolveAuthUser(c);
  const data = await getUsuarioPublicoById(c.env.financeDB, authUser.id);
  return c.json({ data }, 200);
});
