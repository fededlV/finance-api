import { strToU8, zipSync } from 'fflate';

export interface XlsxSheet {
  name: string;
  headers: readonly string[];
  rows: readonly (readonly string[])[];
}

// XML 1.0 forbids control characters except HT (\x09), LF (\x0A), and CR (\x0D).
// oxlint-disable-next-line no-control-regex
const INVALID_XML_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

const sanitizeXmlText = (value: string): string => value.replace(INVALID_XML_CONTROL_CHARS, '');

const escapeXml = (value: string): string =>
  sanitizeXmlText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const sanitizeSheetName = (name: string, index: number): string => {
  const cleaned = sanitizeXmlText(name)
    .replace(/[\\/?*[\]:]/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || `Sheet${index}`;
};

const toColumnRef = (zeroBasedIndex: number): string => {
  let n = zeroBasedIndex + 1;
  let ref = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    ref = String.fromCharCode(65 + rem) + ref;
    n = Math.floor((n - 1) / 26);
  }
  return ref;
};

const buildWorksheetXml = (sheet: XlsxSheet): string => {
  const allRows: readonly (readonly string[])[] = [sheet.headers, ...sheet.rows];
  const rowsXml = allRows
    .map((cells, rowIdx) => {
      const rowNum = rowIdx + 1;
      const cellsXml = cells
        .map((cell, colIdx) => {
          const ref = `${toColumnRef(colIdx)}${rowNum}`;
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${rowsXml}</sheetData>` +
    '</worksheet>'
  );
};

export const buildXlsxWorkbook = (sheets: readonly XlsxSheet[]): Uint8Array<ArrayBuffer> => {
  const files: Record<string, Uint8Array> = {};

  const sheetOverrides: string[] = [];
  const workbookSheets: string[] = [];
  const workbookRels: string[] = [];

  sheets.forEach((sheet, idx) => {
    const sheetIndex = idx + 1;
    const safeName = escapeXml(sanitizeSheetName(sheet.name, sheetIndex));
    sheetOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${sheetIndex}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    );
    workbookSheets.push(
      `<sheet name="${safeName}" sheetId="${sheetIndex}" r:id="rId${sheetIndex}"/>`,
    );
    workbookRels.push(
      `<Relationship Id="rId${sheetIndex}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetIndex}.xml"/>`,
    );
    files[`xl/worksheets/sheet${sheetIndex}.xml`] = strToU8(buildWorksheetXml(sheet));
  });

  files['[Content_Types].xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheetOverrides.join('') +
      '</Types>',
  );

  files['_rels/.rels'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>',
  );

  files['xl/workbook.xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `<sheets>${workbookSheets.join('')}</sheets>` +
      '</workbook>',
  );

  files['xl/_rels/workbook.xml.rels'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      workbookRels.join('') +
      '</Relationships>',
  );

  const zipped = zipSync(files, { level: 6 });
  const copy = new Uint8Array(new ArrayBuffer(zipped.byteLength));
  copy.set(zipped);
  return copy;
};
