import { posix } from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

/** Builds a SYNTHETIC .xlsx in memory: { sheetName: [headerRow, ...rows] }. */
export async function buildWorkbook(sheets: Record<string, unknown[][]>): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = workbook.addWorksheet(name);
    for (const row of rows) sheet.addRow(row);
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}

const BOM = String.fromCharCode(0xfeff);
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/**
 * Rewrites a synthetic workbook into the package style of the real Board-Batikh files
 * (OpenXML-SDK style): UTF-8 BOM, absolute relationship targets and an "x:" prefix on every
 * SpreadsheetML element. Plain ExcelJS 4.4 cannot read the result; Excel can.
 */
export async function toOpenXmlSdkStyle(xlsx: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(xlsx);
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !/\.(xml|rels)$/i.test(entry.name)) continue;
    let xml = await entry.async('string');
    if (entry.name.endsWith('.rels')) {
      const dir = posix.dirname(posix.dirname(entry.name));
      const base = dir === '.' ? '' : dir;
      xml = xml.replace(/Target="(?!\/)(?![a-z]+:)([^"]*)"/g, (_m, target: string) => `Target="/${posix.join(base, target)}"`);
    } else if (xml.includes(`xmlns="${MAIN_NS}"`)) {
      xml = xml.replace(`xmlns="${MAIN_NS}"`, `xmlns:x="${MAIN_NS}"`).replace(/<(\/?)([A-Za-z][\w.-]*)(?=[\s/>])/g, '<$1x:$2');
    }
    zip.file(entry.name, BOM + xml);
  }
  return zip.generateAsync({ type: 'uint8array' });
}

/** A small synthetic CAH workbook in the documented sheet layout. */
export function syntheticCahSheets(): Record<string, unknown[][]> {
  return {
    Packs: [
      ['Pack', 'Language', 'Style', 'Credit', 'On'],
      ['CAH - English - Synthetic', 'English', 'Synthetic', '', 'on'],
      ['CAH - Arabic - Synthetic', 'Arabic', 'All tones', '', 'on'],
    ],
    'Black cards': [
      ['Card ID', 'Pack', 'Text', 'Tone', 'Arabic', 'On'],
      ['SY-B001', 'CAH - English - Synthetic', 'Synthetic black ___.', 'General', 'ترجمة اصطناعية ___', 'on'],
      ['SY-B002', 'CAH - English - Synthetic', '___ versus ___.', 'Dark', '', ''],
      ['SA-B001', 'CAH - Arabic - Synthetic', 'بطاقة اصطناعية ___', 'Family', '', 'on'],
    ],
    'White cards': [
      ['Card ID', 'Pack', 'Text', 'Tone', 'Fill timing', 'On'],
      ['SY-W001', 'CAH - English - Synthetic', 'A synthetic answer', 'General', '', 'on'],
      ['SY-W002', 'CAH - English - Synthetic', "{player}'s synthetic secret", 'Personal', 'reveal', 'on'],
    ],
    'Credits & legend': [['Legend'], ['Synthetic workbook for tests']],
  };
}

const CARD_HEADERS = ['Card ID', 'Pack', 'Text', 'Tone', 'Enabled', 'Created date', 'Arabic translation', 'Fill timing'];
const PACK_HEADERS = ['Pack', 'Language', 'Style', 'Enabled', 'Credit', 'License'];

/**
 * SYNTHETIC workbooks in the EXACT layout of the real Board-Batikh files (headers, sheet names,
 * "Western Armenian", "When dealt", credit/license, Meme photo sheets). Text is placeholder content.
 */
export function realLayoutCahSheets(): Record<string, unknown[][]> {
  return {
    Packs: [
      PACK_HEADERS,
      ['CAH - English - Classic', 'English', 'Classic', 'true', 'Synthetic Games LLC', 'CC BY-NC-SA 2.0'],
      ['CAH - English - Personal', 'English', 'Personal', 'true', '', ''],
      ['CAH - Arabic - All tones', 'Arabic', 'All tones', 'true', '', ''],
      ['CAH - Western Armenian - All tones', 'Western Armenian', 'All tones', 'true', '', ''],
    ],
    'Black cards': [
      [...CARD_HEADERS, 'Pick'],
      ['ZC-B001', 'CAH - English - Classic', 'Synthetic question without a blank?', 'Family', 'true', '', '', '', '1'],
      ['ZC-B002', 'CAH - English - Classic', 'Synthetic ___ meets ___.', 'Dark', 'true', '', '', '', '2'],
      ['ZR-B001', 'CAH - Arabic - All tones', 'ليش {player} {player:بيحب|بتحب} ___؟', 'Personal', 'true', '', '', '', '1'],
      ['ZY-B001', 'CAH - Western Armenian - All tones', 'Ինչո՞ւ ___ կը սիրէ {player}ը։', 'General', 'true', '', '', '', '1'],
    ],
    'White cards': [
      CARD_HEADERS,
      ['ZC-W001', 'CAH - English - Classic', 'A synthetic answer 🎄', 'General', 'true', '', '', ''],
      ['ZP-W001', 'CAH - English - Personal', "{player}'s synthetic {player:beard|braid}", 'Personal', 'true', '2026-11-21', '', 'When dealt'],
      ['ZR-W001', 'CAH - Arabic - All tones', 'جواب اصطناعي', 'Family', 'true', '', '', ''],
      ['ZY-W001', 'CAH - Western Armenian - All tones', 'Փորձնական պատասխան', 'Dark', 'true', '', '', ''],
    ],
    'Credits & legend': [['Item', 'Details'], ['Source', 'synthetic']],
  };
}

export function realLayoutEaySheets(): Record<string, unknown[][]> {
  return {
    Packs: [
      PACK_HEADERS,
      ['Enough About You - English - General', 'English', 'General', 'true', '', ''],
      ['Enough About You - English - Dark', 'English', 'Dark', 'true', '', ''],
      ['Enough About You - English - Help topics', 'English', 'Help topics', 'true', '', ''],
    ],
    Questions: [
      CARD_HEADERS,
      ['ZE-EG-001', 'Enough About You - English - General', 'What did {player} synthesize?', 'General', 'true', '', '', ''],
      ['ZE-EG-002', 'Enough About You - English - General', 'When did {player} last test?', 'Family', 'true', '', '', ''],
    ],
    'Help topics': [CARD_HEADERS, ['ZE-EH-001', 'Enough About You - English - Help topics', 'Tests', '', 'true', '', '', '']],
    'Credits & legend': [['Item', 'Details'], ['Source', 'synthetic']],
  };
}

export function realLayoutMemeSheets(): Record<string, unknown[][]> {
  return {
    Packs: [
      PACK_HEADERS,
      ['What Do You Meme - English - General', 'English', 'General', 'true', '', ''],
      ['What Do You Meme - Photos - General', '', 'General', 'true', '', ''],
      ['What Do You Meme - Photos - Personal', '', 'Personal', 'true', '', ''],
    ],
    Captions: [
      [...CARD_HEADERS, 'Genre'],
      ['ZM-EG-001', 'What Do You Meme - English - General', 'When the synthetic build passes', 'General', 'true', '', '', '', 'Testing'],
      ['ZM-EG-002', 'What Do You Meme - English - General', '{player} when the test is flaky', 'Personal', 'true', '', '', 'When dealt', 'Testing'],
    ],
    Photos: [
      ['Card ID', 'Pack', 'Review status', 'Asset status', 'Enabled', 'File path', 'Source URL'],
      ['ZM-PG-001', 'What Do You Meme - Photos - General', 'Approved', 'Missing archive', 'false', '', ''],
    ],
    'Rejected photos': [['Card ID', 'Review status'], ['ZM-PG-002', 'Rejected']],
    'Photo ideas': [['Category', 'Idea'], ['General', 'A synthetic idea']],
    'Credits & legend': [['Item', 'Details'], ['Source', 'synthetic']],
  };
}
