import { AppError } from '../middlewares/error.middleware';
import type { CreatePresupuestoInput, PatchPresupuestoInput } from '../schemas/presupuesto.schema';
import type { Presupuesto } from '../types/models';

const isForeignKeyError = (error: unknown): boolean => {
  return error instanceof Error && error.message.includes('FOREIGN KEY constraint failed');
};

const isCheckError = (error: unknown): boolean => {
  return error instanceof Error && error.message.includes('CHECK constraint failed');
};

const isUniqueConstraintError = (error: unknown): boolean => {
  return error instanceof Error && error.message.includes('UNIQUE constraint failed');
};

const getChangedRows = (result: D1Result<unknown>): number => {
  const maybeMeta = result.meta as { changes?: number } | undefined;
  return maybeMeta?.changes ?? 0;
};

const assertPeriodOwned = async (
  db: D1Database,
  periodoId: number,
  usuarioId: number,
): Promise<void> => {
  const row = await db
    .prepare('SELECT id FROM periodos WHERE id = ? AND usuario_id = ?')
    .bind(periodoId, usuarioId)
    .first<{ id: number }>();

  if (!row) {
    throw new AppError('Periodo no encontrado.', 404);
  }
};

export const listPresupuestos = async (
  db: D1Database,
  usuarioId: number,
  periodoId?: number,
): Promise<Presupuesto[]> => {
  let sql = `SELECT pr.id, pr.periodo_id, pr.categoria_id, pr.monto_limite
             FROM presupuestos pr
             JOIN periodos p ON pr.periodo_id = p.id
             WHERE p.usuario_id = ?`;

  const params: number[] = [usuarioId];

  if (periodoId !== undefined) {
    sql += ' AND pr.periodo_id = ?';
    params.push(periodoId);
  }

  sql += ' ORDER BY pr.id DESC';

  const result = await db
    .prepare(sql)
    .bind(...params)
    .all<Presupuesto>();

  return result.results;
};

export const getPresupuestoById = async (
  db: D1Database,
  id: number,
  usuarioId: number,
): Promise<Presupuesto> => {
  const presupuesto = await db
    .prepare(
      `SELECT pr.id, pr.periodo_id, pr.categoria_id, pr.monto_limite
       FROM presupuestos pr
       JOIN periodos p ON pr.periodo_id = p.id
       WHERE pr.id = ? AND p.usuario_id = ?`,
    )
    .bind(id, usuarioId)
    .first<Presupuesto>();

  if (!presupuesto) {
    throw new AppError('Presupuesto no encontrado.', 404);
  }

  return presupuesto;
};

export const createOrReplacePresupuesto = async (
  db: D1Database,
  input: CreatePresupuestoInput,
  usuarioId: number,
): Promise<Presupuesto> => {
  await assertPeriodOwned(db, input.periodo_id, usuarioId);

  try {
    await db
      .prepare(
        `INSERT INTO presupuestos (periodo_id, categoria_id, monto_limite)
         VALUES (?, ?, ?)`,
      )
      .bind(input.periodo_id, input.categoria_id, input.monto_limite)
      .run();

    const presupuesto = await db
      .prepare(
        `SELECT pr.id, pr.periodo_id, pr.categoria_id, pr.monto_limite
         FROM presupuestos pr
         JOIN periodos p ON pr.periodo_id = p.id
         WHERE pr.periodo_id = ? AND pr.categoria_id = ? AND p.usuario_id = ?`,
      )
      .bind(input.periodo_id, input.categoria_id, usuarioId)
      .first<Presupuesto>();

    if (!presupuesto) {
      throw new AppError('No se pudo crear el presupuesto.', 500);
    }

    return presupuesto;
  } catch (error: unknown) {
    if (isForeignKeyError(error)) {
      throw new AppError('Periodo o categoria invalida.', 400);
    }

    if (isCheckError(error)) {
      throw new AppError('El monto limite no cumple las restricciones.', 400);
    }

    if (isUniqueConstraintError(error)) {
      throw new AppError('Ya existe un presupuesto para ese periodo y categoria.', 409);
    }

    throw error;
  }
};

export const patchPresupuesto = async (
  db: D1Database,
  id: number,
  input: PatchPresupuestoInput,
  usuarioId: number,
): Promise<Presupuesto> => {
  try {
    const result = await db
      .prepare(
        'UPDATE presupuestos SET monto_limite = ? WHERE id = ? AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?)',
      )
      .bind(input.monto_limite, id, usuarioId)
      .run();

    if (getChangedRows(result) === 0) {
      throw new AppError('Presupuesto no encontrado.', 404);
    }

    return getPresupuestoById(db, id, usuarioId);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      throw error;
    }

    if (isCheckError(error)) {
      throw new AppError('El monto limite no cumple las restricciones.', 400);
    }

    throw error;
  }
};

export const deletePresupuesto = async (
  db: D1Database,
  id: number,
  usuarioId: number,
): Promise<void> => {
  const result = await db
    .prepare(
      'DELETE FROM presupuestos WHERE id = ? AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?)',
    )
    .bind(id, usuarioId)
    .run();

  if (getChangedRows(result) === 0) {
    throw new AppError('Presupuesto no encontrado.', 404);
  }
};
