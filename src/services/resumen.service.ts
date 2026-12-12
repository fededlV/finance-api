import { AppError } from '../middlewares/error.middleware';
import type {
  ComparativaItem,
  ComparativaResumen,
  GastoPorCategoria,
  Periodo,
  PresupuestoEstado,
  ResumenPeriodo,
} from '../types/models';

interface AggregateRow {
  total: number | null;
}

const toNumber = (value: number | null | undefined): number => {
  return typeof value === 'number' ? value : 0;
};

const round2 = (value: number): number => {
  return Math.round(value * 100) / 100;
};

const calcPercentageChange = (current: number, previous: number): number => {
  if (previous === 0) {
    if (current === 0) {
      return 0;
    }

    return 100;
  }

  return round2(((current - previous) / previous) * 100);
};

const getPeriodById = async (db: D1Database, id: number, usuarioId: number): Promise<Periodo> => {
  const period = await db
    .prepare(
      `SELECT id, mes, anio, dinero_inicial, tipo_cambio_usd, creado_en
       FROM periodos
       WHERE id = ? AND usuario_id = ?`,
    )
    .bind(id, usuarioId)
    .first<Periodo>();

  if (!period) {
    throw new AppError('Periodo no encontrado.', 404);
  }

  return period;
};

const getTotalsForPeriod = async (
  db: D1Database,
  periodoId: number,
): Promise<{ total_gastado: number; total_ahorrado_ars: number }> => {
  const [spentResult, savedArsResult] = await db.batch([
    db
      .prepare('SELECT COALESCE(SUM(monto), 0) AS total FROM gastos WHERE periodo_id = ?')
      .bind(periodoId),
    db
      .prepare(
        "SELECT COALESCE(SUM(monto), 0) AS total FROM ahorros WHERE periodo_id = ? AND moneda = 'ARS'",
      )
      .bind(periodoId),
  ]);

  const spentRow = (spentResult as D1Result<AggregateRow>).results[0];
  const savedArsRow = (savedArsResult as D1Result<AggregateRow>).results[0];

  return {
    total_gastado: toNumber(spentRow?.total),
    total_ahorrado_ars: toNumber(savedArsRow?.total),
  };
};

export const getResumenPeriodo = async (
  db: D1Database,
  periodoId: number,
  usuarioId: number,
): Promise<ResumenPeriodo> => {
  const periodo = await getPeriodById(db, periodoId, usuarioId);

  const [
    ingresosTotalResult,
    gastosTotalResult,
    ahorroArsTotalResult,
    ahorroUsdTotalResult,
    gastosCategoriaResult,
    presupuestosEstadoResult,
  ] = await db.batch([
    db
      .prepare('SELECT COALESCE(SUM(monto), 0) AS total FROM ingresos WHERE periodo_id = ?')
      .bind(periodoId),
    db
      .prepare('SELECT COALESCE(SUM(monto), 0) AS total FROM gastos WHERE periodo_id = ?')
      .bind(periodoId),
    db
      .prepare(
        "SELECT COALESCE(SUM(monto), 0) AS total FROM ahorros WHERE periodo_id = ? AND moneda = 'ARS'",
      )
      .bind(periodoId),
    db
      .prepare(
        "SELECT COALESCE(SUM(monto), 0) AS total FROM ahorros WHERE periodo_id = ? AND moneda = 'USD'",
      )
      .bind(periodoId),
    db
      .prepare(
        `SELECT c.id AS categoria_id, c.nombre AS nombre, COALESCE(SUM(g.monto), 0) AS total
         FROM categorias c
         LEFT JOIN gastos g ON g.categoria_id = c.id AND g.periodo_id = ?
         GROUP BY c.id, c.nombre
         ORDER BY total DESC`,
      )
      .bind(periodoId),
    db
      .prepare(
        `SELECT p.categoria_id AS categoria_id,
                 p.monto_limite AS limite,
                 COALESCE(SUM(g.monto), 0) AS gastado
         FROM presupuestos p
         LEFT JOIN gastos g ON g.categoria_id = p.categoria_id AND g.periodo_id = p.periodo_id
         WHERE p.periodo_id = ?
         GROUP BY p.id, p.categoria_id, p.monto_limite
         ORDER BY p.id DESC`,
      )
      .bind(periodoId),
  ]);

  const totalIngresos =
    toNumber(
      ((ingresosTotalResult as D1Result<AggregateRow>).results[0] as AggregateRow | undefined)
        ?.total,
    ) || 0;
  const totalGastado =
    toNumber(
      ((gastosTotalResult as D1Result<AggregateRow>).results[0] as AggregateRow | undefined)?.total,
    ) || 0;
  const totalAhorradoArs =
    toNumber(
      ((ahorroArsTotalResult as D1Result<AggregateRow>).results[0] as AggregateRow | undefined)
        ?.total,
    ) || 0;
  const totalAhorradoUsd =
    toNumber(
      ((ahorroUsdTotalResult as D1Result<AggregateRow>).results[0] as AggregateRow | undefined)
        ?.total,
    ) || 0;

  const gastosRows = (
    gastosCategoriaResult as D1Result<{
      categoria_id: number;
      nombre: string;
      total: number | null;
    }>
  ).results;

  const gastosPorCategoria: GastoPorCategoria[] = gastosRows.map((row) => {
    const total = toNumber(row.total);
    const porcentaje = totalGastado > 0 ? round2((total / totalGastado) * 100) : 0;

    return {
      categoria_id: row.categoria_id,
      nombre: row.nombre,
      total: round2(total),
      porcentaje,
    };
  });

  const presupuestosRows = (
    presupuestosEstadoResult as D1Result<{
      categoria_id: number;
      limite: number;
      gastado: number | null;
    }>
  ).results;

  const presupuestosEstado: PresupuestoEstado[] = presupuestosRows.map((row) => {
    const gastado = toNumber(row.gastado);
    const porcentajeUsado = row.limite > 0 ? round2((gastado / row.limite) * 100) : 0;

    return {
      categoria_id: row.categoria_id,
      limite: round2(row.limite),
      gastado: round2(gastado),
      porcentaje_usado: porcentajeUsado,
    };
  });

  const totalIngresado = periodo.dinero_inicial + totalIngresos;
  const saldoDisponible = round2(totalIngresado - totalGastado - totalAhorradoArs);
  const porcentajeAhorro =
    totalIngresado > 0 ? round2((totalAhorradoArs / totalIngresado) * 100) : 0;

  return {
    periodo,
    total_ingresado: round2(totalIngresado),
    total_gastado: round2(totalGastado),
    total_ahorrado_ars: round2(totalAhorradoArs),
    total_ahorrado_usd: round2(totalAhorradoUsd),
    saldo_disponible: saldoDisponible,
    porcentaje_ahorro: porcentajeAhorro,
    gastos_por_categoria: gastosPorCategoria,
    presupuestos_estado: presupuestosEstado,
  };
};

export const getComparativaPeriodo = async (
  db: D1Database,
  periodoId: number,
  usuarioId: number,
): Promise<ComparativaResumen> => {
  const actual = await getPeriodById(db, periodoId, usuarioId);

  const prevMes = actual.mes === 1 ? 12 : actual.mes - 1;
  const prevAnio = actual.mes === 1 ? actual.anio - 1 : actual.anio;

  const previousPeriod = await db
    .prepare(
      `SELECT id, mes, anio, dinero_inicial, tipo_cambio_usd, creado_en
       FROM periodos
       WHERE usuario_id = ? AND mes = ? AND anio = ?`,
    )
    .bind(usuarioId, prevMes, prevAnio)
    .first<Periodo>();

  const currentTotals = await getTotalsForPeriod(db, actual.id);

  const previousTotals = previousPeriod
    ? await getTotalsForPeriod(db, previousPeriod.id)
    : { total_gastado: 0, total_ahorrado_ars: 0 };

  const periodoActual: ComparativaItem = {
    id: actual.id,
    mes: actual.mes,
    anio: actual.anio,
    total_gastado: round2(currentTotals.total_gastado),
    total_ahorrado_ars: round2(currentTotals.total_ahorrado_ars),
  };

  const periodoAnterior: ComparativaItem = {
    id: previousPeriod?.id ?? 0,
    mes: previousPeriod?.mes ?? prevMes,
    anio: previousPeriod?.anio ?? prevAnio,
    total_gastado: round2(previousTotals.total_gastado),
    total_ahorrado_ars: round2(previousTotals.total_ahorrado_ars),
  };

  return {
    periodo_actual: periodoActual,
    periodo_anterior: periodoAnterior,
    variacion_gastos_pct: calcPercentageChange(
      periodoActual.total_gastado,
      periodoAnterior.total_gastado,
    ),
    variacion_ahorros_pct: calcPercentageChange(
      periodoActual.total_ahorrado_ars,
      periodoAnterior.total_ahorrado_ars,
    ),
  };
};

export interface ExportData {
  gastos: Array<{ fecha: string; descripcion: string; monto: number; nota: string | null }>;
  ingresos: Array<{ fecha: string; descripcion: string; monto: number; nota: string | null }>;
  ahorros: Array<{
    fecha: string;
    descripcion: string;
    monto: number;
    moneda: 'ARS' | 'USD';
    origen: string | null;
    nota: string | null;
  }>;
}

export const getExportData = async (
  db: D1Database,
  periodoId: number,
  usuarioId: number,
): Promise<ExportData> => {
  // Validate period exists and belongs to current user
  await getPeriodById(db, periodoId, usuarioId);

  const [gastosResult, ingresosResult, ahorrosResult] = await db.batch([
    db
      .prepare(
        `SELECT fecha, descripcion, monto, nota FROM gastos WHERE periodo_id = ? ORDER BY fecha ASC, id ASC`,
      )
      .bind(periodoId),
    db
      .prepare(
        `SELECT fecha, descripcion, monto, nota FROM ingresos WHERE periodo_id = ? ORDER BY fecha ASC, id ASC`,
      )
      .bind(periodoId),
    db
      .prepare(
        `SELECT fecha, descripcion, monto, moneda, origen, nota FROM ahorros WHERE periodo_id = ? ORDER BY fecha ASC, id ASC`,
      )
      .bind(periodoId),
  ]);

  return {
    gastos: (gastosResult as D1Result<ExportData['gastos'][number]>).results,
    ingresos: (ingresosResult as D1Result<ExportData['ingresos'][number]>).results,
    ahorros: (ahorrosResult as D1Result<ExportData['ahorros'][number]>).results,
  };
};
