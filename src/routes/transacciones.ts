import { Hono } from 'hono';
import { AppError } from '../middlewares/error.middleware';
import { getExportData } from '../services/resumen.service';
import { buildXlsxWorkbook } from '../utils/xlsx';
import type { AppVariables, Env } from '../types/env';

const parsePositiveInt = (value: string, field: string): number => {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new AppError(`${field} invalido.`, 400);
  }

  return parsed;
};

export const transaccionesRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

transaccionesRoutes.get('/exportar', async (c) => {
  const queryVal = c.req.query('periodo_id');
  if (!queryVal) {
    throw new AppError('periodo_id es requerido.', 400);
  }
  const periodoId = parsePositiveInt(queryVal, 'periodo_id');

  const usuarioId = c.get('authUser')!.id;
  const { gastos, ingresos, ahorros } = await getExportData(c.env.financeDB, periodoId, usuarioId);

  const formatMonto = (montoCents: number, moneda: string = 'ARS'): string => {
    const value = montoCents / 100;
    if (moneda === 'USD') {
      return `U$S ${value.toFixed(2)}`;
    }
    return `$ ${value.toFixed(2)}`;
  };

  const headers = ['Fecha', 'Descripción', 'Monto Formateado', 'Nota/Origen'] as const;

  const excelBuffer = buildXlsxWorkbook([
    {
      name: 'Gastos',
      headers,
      rows: gastos.map((g) => [g.fecha, g.descripcion, formatMonto(g.monto), g.nota || '']),
    },
    {
      name: 'Ingresos',
      headers,
      rows: ingresos.map((i) => [i.fecha, i.descripcion, formatMonto(i.monto), i.nota || '']),
    },
    {
      name: 'Ahorros',
      headers,
      rows: ahorros.map((a) => {
        let notaOrigen = '';
        if (a.origen && a.nota) {
          notaOrigen = `${a.origen} - ${a.nota}`;
        } else if (a.origen) {
          notaOrigen = a.origen;
        } else if (a.nota) {
          notaOrigen = a.nota;
        }
        return [a.fecha, a.descripcion, formatMonto(a.monto, a.moneda), notaOrigen];
      }),
    },
  ]);

  return c.body(excelBuffer, 200, {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename=Resumen_Periodo_${periodoId}.xlsx`,
  });
});
