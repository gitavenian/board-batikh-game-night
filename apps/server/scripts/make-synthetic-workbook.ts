/**
 * Writes a SYNTHETIC sample CAH workbook in the provisional import layout to
 * test/fixtures/generated/ (git-ignored), so the layout can be compared with the real files.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWorkbook, syntheticCahSheets } from '../test/fixtures/workbook-builder';

async function main(): Promise<void> {
  const dir = join(__dirname, '..', 'test', 'fixtures', 'generated');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'Synthetic-CAH-import-layout.xlsx');
  writeFileSync(file, await buildWorkbook(syntheticCahSheets()));
  console.log(`Wrote ${file}`);
}

void main();
