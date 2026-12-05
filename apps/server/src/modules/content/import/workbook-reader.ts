import ExcelJS from 'exceljs';

/** A cell value normalized to plain data. */
export type CellValue = string | number | boolean | null;

export interface RawRow {
  /** 1-based Excel row number (for error messages). */
  rowNumber: number;
  /** Values keyed by normalized header. */
  values: Record<string, CellValue>;
}

export interface RawSheet {
  name: string;
  /** Normalized headers in column order. */
  headers: string[];
  rows: RawRow[];
}

export interface RawWorkbook {
  sheets: RawSheet[];
}

/** "Card ID " → "card id"; collapses whitespace, lowercases. */
export function normalizeHeader(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function toCellValue(value: ExcelJS.CellValue): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((part) => part.text).join('');
    if ('formula' in value || 'sharedFormula' in value) return toCellValue((value as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    if ('hyperlink' in value) return String((value as ExcelJS.CellHyperlinkValue).text ?? '');
    if ('error' in value) return null;
  }
  return String(value);
}

function isEmpty(value: CellValue): boolean {
  return value === null || (typeof value === 'string' && value.trim() === '');
}

/** Reads an .xlsx buffer into plain sheets/rows. Pure parsing — no database access. */
export async function readWorkbook(buffer: ArrayBuffer | Uint8Array): Promise<RawWorkbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as ArrayBuffer);
  const sheets: RawSheet[] = [];

  workbook.eachSheet((worksheet) => {
    let headers: string[] | null = null;
    const rows: RawRow[] = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const cells: CellValue[] = [];
      for (let col = 1; col <= row.cellCount; col += 1) cells.push(toCellValue(row.getCell(col).value));
      if (cells.every(isEmpty)) return;
      if (!headers) {
        headers = cells.map((cell) => (cell === null ? '' : normalizeHeader(String(cell))));
        return;
      }
      const values: Record<string, CellValue> = {};
      headers.forEach((header, index) => {
        if (!header) return;
        const cell = cells[index] ?? null;
        values[header] = typeof cell === 'string' ? cell.trim() : cell;
      });
      rows.push({ rowNumber, values });
    });
    sheets.push({ name: worksheet.name, headers: headers ?? [], rows });
  });

  return { sheets };
}
