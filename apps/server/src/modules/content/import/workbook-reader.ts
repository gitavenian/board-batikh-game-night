import { posix } from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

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

const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const BOM = '﻿';
const ABSOLUTE_TARGET = /Target="\/([^"]*)"/g;
const NS_PREFIX = /xmlns:([A-Za-z_][\w.-]*)="http:\/\/schemas\.openxmlformats\.org\/spreadsheetml\/2006\/main"/;

/**
 * In-memory package normalization for ExcelJS (approved 2026-12-07). Some writers (OpenXML-SDK style,
 * e.g. the real Board-Batikh workbooks) produce valid .xlsx files that ExcelJS 4.4 cannot read:
 *  - a UTF-8 BOM before the XML declaration,
 *  - absolute part paths in relationships (Target="/xl/workbook.xml"),
 *  - a namespace PREFIX for SpreadsheetML elements (<x:workbook xmlns:x="…/main">).
 * This rewrites a COPY in memory: BOM removed, targets made relative to their source part, the main
 * namespace made the default one. Cell values and text are not touched. The original file is never
 * modified. Packages already in ExcelJS's style pass through unchanged.
 */
export async function normalizeXlsxPackage(buffer: ArrayBuffer | Uint8Array): Promise<{ data: Uint8Array; changed: boolean }> {
  const zip = await JSZip.loadAsync(buffer);
  let changed = false;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !/\.(xml|rels)$/i.test(entry.name)) continue;
    const before = await entry.async('string');
    let xml = before.startsWith(BOM) ? before.slice(1) : before;
    if (entry.name.endsWith('.rels')) {
      // "xl/_rels/workbook.xml.rels" describes "xl/workbook.xml" → its targets are relative to "xl".
      const sourceDir = posix.dirname(posix.dirname(entry.name));
      const base = sourceDir === '.' ? '' : sourceDir;
      xml = xml.replace(ABSOLUTE_TARGET, (_match, target: string) => `Target="${posix.relative(base, target)}"`);
    } else {
      const prefix = NS_PREFIX.exec(xml)?.[1];
      if (prefix) {
        xml = xml
          .replace(new RegExp(`<(/?)${prefix}:`, 'g'), '<$1')
          .replace(`xmlns:${prefix}="${SPREADSHEET_NS}"`, `xmlns="${SPREADSHEET_NS}"`);
      }
    }
    if (xml !== before) {
      zip.file(entry.name, xml);
      changed = true;
    }
  }
  if (!changed) return { data: buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), changed };
  return { data: await zip.generateAsync({ type: 'uint8array' }), changed };
}

/** Reads an .xlsx buffer into plain sheets/rows. Pure parsing — no database access. */
export async function readWorkbook(buffer: ArrayBuffer | Uint8Array): Promise<RawWorkbook> {
  const { data } = await normalizeXlsxPackage(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(data as unknown as ArrayBuffer);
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
