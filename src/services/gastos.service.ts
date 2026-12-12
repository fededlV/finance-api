import { AppError } from '../middlewares/error.middleware';
import type { CreateGastoInput, PatchGastoInput, PutGastoInput } from '../schemas/gasto.schema';
import type { Gasto } from '../types/models';

interface GastoFilters {
  periodo_id?: number;
  categoria_id?: number;
  fecha_desde?: string;
  fecha_hasta?: string;
}

const isUniqueConstraintError = (error: unknown): boolean => {
  return error instanceof Error && error.message.includes('UNIQUE constraint failed');
};

const isForeignKeyError = (error: unknown): boolean => {
  return error instanceof Error && error.message.includes('FOREIGN KEY constraint failed');
};

const isCheckError = (error: unknown): boolean => {
  return error instanceof Error && error.message.includes('CHECK constraint failed');
};

const getChangedRows = (result: D1Result<unknown>): number => {
  const maybeMeta = result.meta as { changes?: number } | undefined;
  return maybeMeta?.changes ?? 0;
};

const getLastRowId = (result: D1Result<unknown>): number | null => {
  const maybeMeta = result.meta as { last_row_id?: number } | undefined;
  return typeof maybeMeta?.last_row_id === 'number' ? maybeMeta.last_row_id : null;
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

export const listGastos = async (
  db: D1Database,
  filters: GastoFilters,
  usuarioId: number,
): Promise<Gasto[]> => {
  let sql = `SELECT g.id, g.periodo_id, g.categoria_id, g.descripcion, g.monto, g.fecha, g.nota, g.creado_en, g.modificado_en
             FROM gastos g
             JOIN periodos p ON g.periodo_id = p.id
             WHERE p.usuario_id = ?`;

  const params: Array<number | string> = [usuarioId];

  if (filters.periodo_id !== undefined) {
    sql += ' AND g.periodo_id = ?';
    params.push(filters.periodo_id);
  }

  if (filters.categoria_id !== undefined) {
    sql += ' AND g.categoria_id = ?';
    params.push(filters.categoria_id);
  }

  if (filters.fecha_desde !== undefined) {
    sql += ' AND g.fecha >= ?';
    params.push(filters.fecha_desde);
  }

  if (filters.fecha_hasta !== undefined) {
    sql += ' AND g.fecha <= ?';
    params.push(filters.fecha_hasta);
  }

  sql += ' ORDER BY g.fecha DESC, g.id DESC';

  const result = await db
    .prepare(sql)
    .bind(...params)
    .all<Gasto>();

  return result.results;
};

export const getGastoById = async (
  db: D1Database,
  id: number,
  usuarioId: number,
): Promise<Gasto> => {
  const gasto = await db
    .prepare(
      `SELECT g.id, g.periodo_id, g.categoria_id, g.descripcion, g.monto, g.fecha, g.nota, g.creado_en, g.modificado_en
       FROM gastos g
       JOIN periodos p ON g.periodo_id = p.id
       WHERE g.id = ? AND p.usuario_id = ?`,
    )
    .bind(id, usuarioId)
    .first<Gasto>();

  if (!gasto) {
    throw new AppError('Gasto no encontrado.', 404);
  }

  return gasto;
};

export const createGasto = async (
  db: D1Database,
  input: CreateGastoInput,
  usuarioId: number,
): Promise<Gasto> => {
  await assertPeriodOwned(db, input.periodo_id, usuarioId);

  try {
    const result = await db
      .prepare(
        `INSERT INTO gastos (periodo_id, categoria_id, descripcion, monto, fecha, nota)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.periodo_id,
        input.categoria_id,
        input.descripcion,
        input.monto,
        input.fecha,
        input.nota ?? null,
      )
      .run();

    const rowId = getLastRowId(result);

    if (!rowId) {
      throw new AppError('No se pudo crear el gasto.', 500);
    }

    return getGastoById(db, rowId, usuarioId);
  } catch (error: unknown) {
    if (isForeignKeyError(error)) {
      throw new AppError('Periodo o categoria invalida.', 400);
    }

    if (isCheckError(error)) {
      throw new AppError('Los datos del gasto no cumplen las restricciones.', 400);
    }

    if (isUniqueConstraintError(error)) {
      throw new AppError('El gasto entra en conflicto con una restriccion unica.', 409);
    }

    throw error;
  }
};

export const replaceGasto = async (
  db: D1Database,
  id: number,
  input: PutGastoInput,
  usuarioId: number,
): Promise<Gasto> => {
  try {
    const result = await db
      .prepare(
        `UPDATE gastos
         SET periodo_id = ?, categoria_id = ?, descripcion = ?, monto = ?, fecha = ?, nota = ?, modificado_en = datetime('now')
         WHERE id = ?
           AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?)
           AND ? IN (SELECT id FROM periodos WHERE usuario_id = ?)`,
      )
      .bind(
        input.periodo_id,
        input.categoria_id,
        input.descripcion,
        input.monto,
        input.fecha,
        input.nota ?? null,
        id,
        usuarioId,
        input.periodo_id,
        usuarioId,
      )
      .run();

    if (getChangedRows(result) === 0) {
      await getGastoById(db, id, usuarioId);
      throw new AppError('Periodo no encontrado.', 404);
    }

    return getGastoById(db, id, usuarioId);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      throw error;
    }

    if (isForeignKeyError(error)) {
      throw new AppError('Periodo o categoria invalida.', 400);
    }

    if (isCheckError(error)) {
      throw new AppError('Los datos del gasto no cumplen las restricciones.', 400);
    }

    throw error;
  }
};

export const patchGasto = async (
  db: D1Database,
  id: number,
  input: PatchGastoInput,
  usuarioId: number,
): Promise<Gasto> => {
  const updates: string[] = [];
  const params: Array<number | string | null> = [];

  if (input.periodo_id !== undefined) {
    updates.push('periodo_id = ?');
    params.push(input.periodo_id);
  }

  if (input.categoria_id !== undefined) {
    updates.push('categoria_id = ?');
    params.push(input.categoria_id);
  }

  if (input.descripcion !== undefined) {
    updates.push('descripcion = ?');
    params.push(input.descripcion);
  }

  if (input.monto !== undefined) {
    updates.push('monto = ?');
    params.push(input.monto);
  }

  if (input.fecha !== undefined) {
    updates.push('fecha = ?');
    params.push(input.fecha);
  }

  if (input.nota !== undefined) {
    updates.push('nota = ?');
    params.push(input.nota ?? null);
  }

  if (updates.length === 0) {
    throw new AppError('No hay campos para actualizar.', 400);
  }

  updates.push("modificado_en = datetime('now')");
  let whereClause = 'WHERE id = ? AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?)';
  params.push(id, usuarioId);

  if (input.periodo_id !== undefined) {
    whereClause += ' AND ? IN (SELECT id FROM periodos WHERE usuario_id = ?)';
    params.push(input.periodo_id, usuarioId);
  }

  try {
    const result = await db
      .prepare(`UPDATE gastos SET ${updates.join(', ')} ${whereClause}`)
      .bind(...params)
      .run();

    if (getChangedRows(result) === 0) {
      if (input.periodo_id !== undefined) {
        await getGastoById(db, id, usuarioId);
        throw new AppError('Periodo no encontrado.', 404);
      }
      throw new AppError('Gasto no encontrado.', 404);
    }

    return getGastoById(db, id, usuarioId);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      throw error;
    }

    if (isForeignKeyError(error)) {
      throw new AppError('Periodo o categoria invalida.', 400);
    }

    if (isCheckError(error)) {
      throw new AppError('Los datos del gasto no cumplen las restricciones.', 400);
    }

    throw error;
  }
};

export const deleteGasto = async (db: D1Database, id: number, usuarioId: number): Promise<void> => {
  const result = await db
    .prepare(
      'DELETE FROM gastos WHERE id = ? AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?)',
    )
    .bind(id, usuarioId)
    .run();

  if (getChangedRows(result) === 0) {
    throw new AppError('Gasto no encontrado.', 404);
  }
};
