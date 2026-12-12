import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { requireAuth } from './middlewares/auth.middleware';
import { errorHandler } from './middlewares/error.middleware';
import { ahorrosRoutes } from './routes/ahorros';
import { authRoutes } from './routes/auth';
import { categoriasRoutes } from './routes/categorias';
import { gastosRoutes } from './routes/gastos';
import { ingresosRoutes } from './routes/ingresos';
import { periodosRoutes } from './routes/periodos';
import { presupuestosRoutes } from './routes/presupuestos';
import { resumenRoutes } from './routes/resumen';
import { transaccionesRoutes } from './routes/transacciones';
import type { AppVariables, Env } from './types/env';

const parseAllowedOrigins = (raw: string | undefined): Set<string> => {
  if (!raw) {
    return new Set();
  }
  return new Set(
    raw
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  );
};

const shouldDisableCache = (pathname: string): boolean => {
  return (
    pathname.startsWith('/auth/') ||
    pathname === '/auth' ||
    pathname.startsWith('/resumen/') ||
    pathname === '/resumen' ||
    pathname === '/transacciones/exportar'
  );
};

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// 1. Outermost security headers (covers 200, 204 preflight, 404, and 500 responses)
app.use('*', async (c, next) => {
  await next();
  c.res.headers.set('X-Content-Type-Options', 'nosniff');
  c.res.headers.set('X-Frame-Options', 'DENY');
  c.res.headers.set('Referrer-Policy', 'no-referrer');
  if (shouldDisableCache(c.req.path)) {
    c.res.headers.set('Cache-Control', 'no-store');
  }
});

// 2. Explicit ALLOWED_ORIGINS CORS allowlist (handles OPTIONS preflight before auth)
app.use(
  '*',
  cors({
    origin: (origin, c) => {
      if (!origin) {
        return '';
      }
      const allowed = parseAllowedOrigins((c.env as Env | undefined)?.ALLOWED_ORIGINS);
      return allowed.has(origin) ? origin : '';
    },
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowHeaders: ['Content-Type', 'Authorization'],
    credentials: false,
  }),
);

// 3. Deny-by-default authentication guard
app.use('*', requireAuth);

app.get('/health', (c) => {
  return c.json(
    {
      status: 'ok',
      timestamp: new Date().toISOString(),
    },
    200,
  );
});

app.route('/auth', authRoutes);
app.route('/categorias', categoriasRoutes);
app.route('/periodos', periodosRoutes);
app.route('/gastos', gastosRoutes);
app.route('/ahorros', ahorrosRoutes);
app.route('/ingresos', ingresosRoutes);
app.route('/presupuestos', presupuestosRoutes);
app.route('/resumen', resumenRoutes);
app.route('/transacciones', transaccionesRoutes);

app.notFound((c) => {
  return c.json({ error: 'Ruta no encontrada.' }, 404);
});

app.onError(errorHandler);

export default app;
