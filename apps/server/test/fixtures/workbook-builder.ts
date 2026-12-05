import ExcelJS from 'exceljs';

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
