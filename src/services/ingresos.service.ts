import { AppError } from '../middlewares/error.middleware';
import type { CreateIngresoInput, PatchIngresoInput } from '../schemas/ingreso.schema';
import type { Ingreso } from '../types/models';

interface IngresoFilters {
  periodo_id?: number;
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

export const listIngresos = async (
  db: D1Database,
  filters: IngresoFilters,
  usuarioId: number,
): Promise<Ingreso[]> => {
  let sql = `SELECT i.id, i.periodo_id, i.descripcion, i.monto, i.fecha, i.nota, i.creado_en, i.modificado_en
             FROM ingresos i
             JOIN periodos p ON i.periodo_id = p.id
             WHERE p.usuario_id = ?`;

  const params: Array<number | string> = [usuarioId];

  if (filters.periodo_id !== undefined) {
    sql += ' AND i.periodo_id = ?';
    params.push(filters.periodo_id);
  }

  sql += ' ORDER BY i.fecha DESC, i.id DESC';

  const result = await db
    .prepare(sql)
    .bind(...params)
    .all<Ingreso>();

  return result.results;
};

export const getIngresoById = async (
  db: D1Database,
  id: number,
  usuarioId: number,
): Promise<Ingreso> => {
  const ingreso = await db
    .prepare(
      `SELECT i.id, i.periodo_id, i.descripcion, i.monto, i.fecha, i.nota, i.creado_en, i.modificado_en
       FROM ingresos i
       JOIN periodos p ON i.periodo_id = p.id
       WHERE i.id = ? AND p.usuario_id = ?`,
    )
    .bind(id, usuarioId)
    .first<Ingreso>();

  if (!ingreso) {
    throw new AppError('Ingreso no encontrado.', 404);
  }

  return ingreso;
};

export const createIngreso = async (
  db: D1Database,
  input: CreateIngresoInput,
  usuarioId: number,
): Promise<Ingreso> => {
  await assertPeriodOwned(db, input.periodo_id, usuarioId);

  try {
    const result = await db
      .prepare(
        `INSERT INTO ingresos (periodo_id, descripcion, monto, fecha, nota)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(input.periodo_id, input.descripcion, input.monto, input.fecha, input.nota ?? null)
      .run();

    const rowId = getLastRowId(result);

    if (!rowId) {
      throw new AppError('No se pudo crear el ingreso.', 500);
    }

    return getIngresoById(db, rowId, usuarioId);
  } catch (error: unknown) {
    if (isForeignKeyError(error)) {
      throw new AppError('Periodo invalido.', 400);
    }

    if (isCheckError(error)) {
      throw new AppError('Los datos del ingreso no cumplen las restricciones.', 400);
    }

    if (isUniqueConstraintError(error)) {
      throw new AppError('El ingreso entra en conflicto con una restriccion unica.', 409);
    }

    throw error;
  }
};

export const patchIngreso = async (
  db: D1Database,
  id: number,
  input: PatchIngresoInput,
  usuarioId: number,
): Promise<Ingreso> => {
  const updates: string[] = [];
  const params: Array<number | string | null> = [];

  if (input.periodo_id !== undefined) {
    updates.push('periodo_id = ?');
    params.push(input.periodo_id);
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
      .prepare(`UPDATE ingresos SET ${updates.join(', ')} ${whereClause}`)
      .bind(...params)
      .run();

    if (getChangedRows(result) === 0) {
      if (input.periodo_id !== undefined) {
        await getIngresoById(db, id, usuarioId);
        throw new AppError('Periodo no encontrado.', 404);
      }
      throw new AppError('Ingreso no encontrado.', 404);
    }

    return getIngresoById(db, id, usuarioId);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      throw error;
    }

    if (isForeignKeyError(error)) {
      throw new AppError('Periodo invalido.', 400);
    }

    if (isCheckError(error)) {
      throw new AppError('Los datos del ingreso no cumplen las restricciones.', 400);
    }

    throw error;
  }
};

export const deleteIngreso = async (
  db: D1Database,
  id: number,
  usuarioId: number,
): Promise<void> => {
  const result = await db
    .prepare(
      'DELETE FROM ingresos WHERE id = ? AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?)',
    )
    .bind(id, usuarioId)
    .run();

  if (getChangedRows(result) === 0) {
    throw new AppError('Ingreso no encontrado.', 404);
  }
};
