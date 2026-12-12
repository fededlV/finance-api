import { AppError } from '../middlewares/error.middleware';
import type { CreateAhorroInput, PatchAhorroInput } from '../schemas/ahorro.schema';
import type { Ahorro } from '../types/models';

interface AhorroFilters {
  periodo_id?: number;
  moneda?: 'ARS' | 'USD';
}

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

export const listAhorros = async (
  db: D1Database,
  filters: AhorroFilters,
  usuarioId: number,
): Promise<Ahorro[]> => {
  let sql = `SELECT a.id, a.periodo_id, a.descripcion, a.monto, a.moneda, a.origen, a.fecha, a.nota, a.creado_en
             FROM ahorros a
             JOIN periodos p ON a.periodo_id = p.id
             WHERE p.usuario_id = ?`;

  const params: Array<number | string> = [usuarioId];

  if (filters.periodo_id !== undefined) {
    sql += ' AND a.periodo_id = ?';
    params.push(filters.periodo_id);
  }

  if (filters.moneda !== undefined) {
    sql += ' AND a.moneda = ?';
    params.push(filters.moneda);
  }

  sql += ' ORDER BY a.fecha DESC, a.id DESC';

  const result = await db
    .prepare(sql)
    .bind(...params)
    .all<Ahorro>();

  return result.results;
};

export const getAhorroById = async (
  db: D1Database,
  id: number,
  usuarioId: number,
): Promise<Ahorro> => {
  const ahorro = await db
    .prepare(
      `SELECT a.id, a.periodo_id, a.descripcion, a.monto, a.moneda, a.origen, a.fecha, a.nota, a.creado_en
       FROM ahorros a
       JOIN periodos p ON a.periodo_id = p.id
       WHERE a.id = ? AND p.usuario_id = ?`,
    )
    .bind(id, usuarioId)
    .first<Ahorro>();

  if (!ahorro) {
    throw new AppError('Ahorro no encontrado.', 404);
  }

  return ahorro;
};

export const createAhorro = async (
  db: D1Database,
  input: CreateAhorroInput,
  usuarioId: number,
): Promise<Ahorro> => {
  await assertPeriodOwned(db, input.periodo_id, usuarioId);

  try {
    const result = await db
      .prepare(
        `INSERT INTO ahorros (periodo_id, descripcion, monto, moneda, origen, fecha, nota)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.periodo_id,
        input.descripcion,
        input.monto,
        input.moneda,
        input.origen ?? null,
        input.fecha,
        input.nota ?? null,
      )
      .run();

    const rowId = getLastRowId(result);

    if (!rowId) {
      throw new AppError('No se pudo crear el ahorro.', 500);
    }

    return getAhorroById(db, rowId, usuarioId);
  } catch (error: unknown) {
    if (isForeignKeyError(error)) {
      throw new AppError('Periodo invalido.', 400);
    }

    if (isCheckError(error)) {
      throw new AppError('Los datos del ahorro no cumplen las restricciones.', 400);
    }

    throw error;
  }
};

export const patchAhorro = async (
  db: D1Database,
  id: number,
  input: PatchAhorroInput,
  usuarioId: number,
): Promise<Ahorro> => {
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

  if (input.moneda !== undefined) {
    updates.push('moneda = ?');
    params.push(input.moneda);
  }

  if (input.origen !== undefined) {
    updates.push('origen = ?');
    params.push(input.origen ?? null);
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

  let whereClause = 'WHERE id = ? AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?)';
  params.push(id, usuarioId);

  if (input.periodo_id !== undefined) {
    whereClause += ' AND ? IN (SELECT id FROM periodos WHERE usuario_id = ?)';
    params.push(input.periodo_id, usuarioId);
  }

  try {
    const result = await db
      .prepare(`UPDATE ahorros SET ${updates.join(', ')} ${whereClause}`)
      .bind(...params)
      .run();

    if (getChangedRows(result) === 0) {
      if (input.periodo_id !== undefined) {
        await getAhorroById(db, id, usuarioId);
        throw new AppError('Periodo no encontrado.', 404);
      }
      throw new AppError('Ahorro no encontrado.', 404);
    }

    return getAhorroById(db, id, usuarioId);
  } catch (error: unknown) {
    if (error instanceof AppError) {
      throw error;
    }

    if (isForeignKeyError(error)) {
      throw new AppError('Periodo invalido.', 400);
    }

    if (isCheckError(error)) {
      throw new AppError('Los datos del ahorro no cumplen las restricciones.', 400);
    }

    throw error;
  }
};

export const deleteAhorro = async (
  db: D1Database,
  id: number,
  usuarioId: number,
): Promise<void> => {
  const result = await db
    .prepare(
      'DELETE FROM ahorros WHERE id = ? AND periodo_id IN (SELECT id FROM periodos WHERE usuario_id = ?)',
    )
    .bind(id, usuarioId)
    .run();

  if (getChangedRows(result) === 0) {
    throw new AppError('Ahorro no encontrado.', 404);
  }
};
