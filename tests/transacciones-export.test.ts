import { SELF } from 'cloudflare:test';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { registerTestUser } from './helpers/auth';

describe('GET /transacciones/exportar', () => {
  it('returns 400 when periodo_id is missing or invalid', async () => {
    const { authHeaders } = await registerTestUser();
    const missing = await SELF.fetch('http://example.com/transacciones/exportar', {
      headers: authHeaders,
    });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: 'periodo_id es requerido.' });

    const invalid = await SELF.fetch('http://example.com/transacciones/exportar?periodo_id=abc', {
      headers: authHeaders,
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'periodo_id invalido.' });

    const zero = await SELF.fetch('http://example.com/transacciones/exportar?periodo_id=0', {
      headers: authHeaders,
    });
    expect(zero.status).toBe(400);
    expect(await zero.json()).toEqual({ error: 'periodo_id invalido.' });
  });

  it('exports a valid 3-sheet OOXML workbook with formatted amounts and XML escaping', async () => {
    const { authHeaders, jsonHeaders } = await registerTestUser();
    const periodRes = await SELF.fetch('http://example.com/periodos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ mes: 8, anio: 2026, dinero_inicial: 100000, tipo_cambio_usd: 1200 }),
    });
    const { data: periodo } = (await periodRes.json()) as { data: { id: number } };

    await SELF.fetch('http://example.com/gastos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        categoria_id: 1,
        descripcion: 'Pan & Café <especial>',
        monto: 125050,
        fecha: '2026-08-03',
        nota: 'Ticket "A"',
      }),
    });

    await SELF.fetch('http://example.com/ingresos', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        descripcion: 'Sueldo',
        monto: 500000,
        fecha: '2026-08-01',
      }),
    });

    await SELF.fetch('http://example.com/ahorros', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        periodo_id: periodo.id,
        descripcion: 'Reserva USD',
        monto: 25000,
        moneda: 'USD',
        origen: 'MEP',
        nota: 'Mes 8',
        fecha: '2026-08-05',
      }),
    });

    const res = await SELF.fetch(
      `http://example.com/transacciones/exportar?periodo_id=${periodo.id}`,
      { headers: authHeaders },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(res.headers.get('content-disposition')).toBe(
      `attachment; filename=Resumen_Periodo_${periodo.id}.xlsx`,
    );

    const bytes = new Uint8Array(await res.arrayBuffer());
    // ZIP magic bytes ("PK\x03\x04")
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);

    const archive = unzipSync(bytes);
    expect(Object.keys(archive)).toEqual(
      expect.arrayContaining([
        '[Content_Types].xml',
        '_rels/.rels',
        'xl/workbook.xml',
        'xl/_rels/workbook.xml.rels',
        'xl/worksheets/sheet1.xml',
        'xl/worksheets/sheet2.xml',
        'xl/worksheets/sheet3.xml',
      ]),
    );

    const workbookXml = strFromU8(archive['xl/workbook.xml']);
    expect(workbookXml).toContain('name="Gastos"');
    expect(workbookXml).toContain('name="Ingresos"');
    expect(workbookXml).toContain('name="Ahorros"');

    const gastosXml = strFromU8(archive['xl/worksheets/sheet1.xml']);
    expect(gastosXml).toContain('Fecha');
    expect(gastosXml).toContain('Descripción');
    expect(gastosXml).toContain('Monto Formateado');
    expect(gastosXml).toContain('Nota/Origen');
    expect(gastosXml).toContain('Pan &amp; Café &lt;especial&gt;');
    expect(gastosXml).toContain('$ 1250.50');
    expect(gastosXml).toContain('Ticket &quot;A&quot;');

    const ingresosXml = strFromU8(archive['xl/worksheets/sheet2.xml']);
    expect(ingresosXml).toContain('Sueldo');
    expect(ingresosXml).toContain('$ 5000.00');

    const ahorrosXml = strFromU8(archive['xl/worksheets/sheet3.xml']);
    expect(ahorrosXml).toContain('Reserva USD');
    expect(ahorrosXml).toContain('U$S 250.00');
    expect(ahorrosXml).toContain('MEP - Mes 8');
  });
});
