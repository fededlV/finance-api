import { Hono } from 'hono';
import { AppError } from '../middlewares/error.middleware';
import { validateBody } from '../middlewares/validate.middleware';
import { createPeriodoSchema, patchPeriodoSchema } from '../schemas/periodo.schema';
import {
  createPeriodo,
  getOrCreatePeriodoActual,
  getPeriodoById,
  listPeriodos,
  patchPeriodo,
} from '../services/periodos.service';
import type { CreatePeriodoInput, PatchPeriodoInput } from '../schemas/periodo.schema';
import type { AppVariables, Env } from '../types/env';

const parsePositiveInt = (value: string, field: string): number => {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new AppError(`${field} invalido.`, 400);
  }

  return parsed;
};

export const periodosRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

periodosRoutes.get('/', async (c) => {
  const usuarioId = c.get('authUser')!.id;
  const data = await listPeriodos(c.env.financeDB, usuarioId);
  return c.json({ data }, 200);
});
periodosRoutes.get('/actual', async (c) => {
  if (!c.env.financeDB) {
    throw new AppError('Base de datos no disponible.', 503);
  }

  const usuarioId = c.get('authUser')!.id;
  const data = await getOrCreatePeriodoActual(c.env.financeDB, usuarioId);
  return c.json({ data }, 200);
});

periodosRoutes.get('/:id', async (c) => {
  const id = parsePositiveInt(c.req.param('id'), 'id');
  const usuarioId = c.get('authUser')!.id;
  const data = await getPeriodoById(c.env.financeDB, id, usuarioId);
  return c.json({ data }, 200);
});

periodosRoutes.post('/', validateBody(createPeriodoSchema), async (c) => {
  const body = c.get('validatedBody') as CreatePeriodoInput;
  const usuarioId = c.get('authUser')!.id;
  const data = await createPeriodo(c.env.financeDB, body, usuarioId);
  return c.json({ data }, 201);
});

periodosRoutes.patch('/:id', validateBody(patchPeriodoSchema), async (c) => {
  const id = parsePositiveInt(c.req.param('id'), 'id');
  const body = c.get('validatedBody') as PatchPeriodoInput;
  const usuarioId = c.get('authUser')!.id;
  const data = await patchPeriodo(c.env.financeDB, id, body, usuarioId);
  return c.json({ data }, 200);
});
