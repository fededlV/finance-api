import type { MiddlewareHandler } from 'hono';
import type { AppVariables, Env } from '../types/env';
import { verifyAccessToken } from '../utils/crypto';
import { AppError } from './error.middleware';

const PUBLIC_ROUTES = new Set<string>([
  'GET /health',
  'HEAD /health',
  'POST /auth/register',
  'POST /auth/login',
  'POST /auth/refresh',
  'POST /auth/logout',
]);

const normalizePath = (pathname: string): string => {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
};

export const requireAuth: MiddlewareHandler<{ Bindings: Env; Variables: AppVariables }> = async (
  c,
  next,
) => {
  const key = `${c.req.method.toUpperCase()} ${normalizePath(c.req.path)}`;
  if (PUBLIC_ROUTES.has(key)) {
    await next();
    return;
  }

  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError('No autorizado.', 401);
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new AppError('No autorizado.', 401);
  }

  const authUser = await verifyAccessToken(token, c.env.JWT_SECRET);
  c.set('authUser', authUser);
  await next();
};
