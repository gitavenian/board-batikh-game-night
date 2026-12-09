/**
 * Arabic translations of ENGLISH cards (2026-12-09). Laptop only.
 *
 *   pnpm translations audit                         → READ-ONLY coverage audit per game (counts only)
 *   pnpm translations export --out <folder>         → READ-ONLY: one missing-translation workbook per
 *        game + manifest.json + SUMMARY.md, into a NEW folder OUTSIDE the repository (never overwrites)
 *   pnpm translations import <file.xlsx>            → READ-ONLY preview of a completed workbook
 *   pnpm translations import <file.xlsx> --apply --confirm <database> --backup <folder> [--allow-updates]
 *        → writes ONLY Arabic translation fields (verified current backup of `cards` required)
 *
 * Output never contains player data, restrictions or secrets — only card IDs, packs, card types,
 * tones and the English/Arabic card text that needs translating.
 */
import { GAME_DISPLAY_NAMES } from '@board-batikh/shared';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { verifyBackupCurrent } from '../src/database/backup';
import { applyTranslationImport, auditGame, buildTranslationWorkbook, previewTranslationImport, TRANSLATION_GAMES } from '../src/modules/content/translation-workbook';
import { connectTarget } from './connect-target';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}
const repoRoot = resolve(__dirname, '../../..');

async function main(): Promise<void> {
  const [command, file] = process.argv.slice(2);
  if (!['audit', 'export', 'import'].includes(command ?? '')) throw new Error('usage: pnpm translations audit | export --out <folder> | import <file.xlsx> [--apply --confirm <db> --backup <folder> [--allow-updates]]');
  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: `translations ${command}` });
  try {
    if (command === 'audit' || command === 'export') {
      const audits = [];
      for (const g of TRANSLATION_GAMES) audits.push(await auditGame(conn, g));
      console.log('game        english  complete  none  partial  invalid  | fields: total  missing  invalid');
      for (const a of audits) console.log(`${a.game.padEnd(11)} ${String(a.englishCards).padStart(7)} ${String(a.complete).padStart(9)} ${String(a.none).padStart(5)} ${String(a.partial).padStart(8)} ${String(a.invalid).padStart(8)}  | ${String(a.fieldsTotal).padStart(13)} ${String(a.fieldsMissing).padStart(8)} ${String(a.fieldsInvalid).padStart(8)}`);
      if (command === 'audit') return;
      const out = resolve(arg('--out') ?? '');
      if (!arg('--out')) throw new Error('--out <folder> is required');
      if (out === repoRoot || out.startsWith(repoRoot + sep)) throw new Error('The export folder must be OUTSIDE the repository');
      if (existsSync(out)) throw new Error('The export folder already exists — choose a new folder (nothing is overwritten)');
      mkdirSync(out, { recursive: true });
      const exportedAt = new Date();
      const manifest: Record<string, unknown>[] = [];
      for (const a of audits) {
        const wb = await buildTranslationWorkbook(conn, a.game, exportedAt);
        if (!wb) {
          manifest.push({ game: a.game, workbook: null, cards: 0, missingFields: 0, invalidFields: 0, note: 'nothing to translate' });
          continue;
        }
        const name = `Board-Batikh-Arabic-Translations-${GAME_DISPLAY_NAMES[a.game].replace(/[^A-Za-z]+/g, '-').replace(/-+$/, '')}.xlsx`;
        writeFileSync(join(out, name), wb.buffer);
        manifest.push({ game: a.game, workbook: name, cards: wb.cards, missingFields: wb.fieldsMissing, invalidFields: wb.fieldsInvalid, sourceFingerprint: wb.fingerprint, fileSha256: createHash('sha256').update(wb.buffer).digest('hex') });
      }
      const doc = { format: 'board-batikh-arabic-translations v1', database: conn.db!.databaseName, exportedAt: exportedAt.toISOString(), audit: audits, workbooks: manifest };
      writeFileSync(join(out, 'manifest.json'), JSON.stringify(doc, null, 2));
      const lines = [
        `# Board Batikh — Arabic translation export`,
        ``,
        `Exported ${exportedAt.toISOString()} from database \`${conn.db!.databaseName}\` (read-only).`,
        ``,
        `| Game | Workbook | Cards | Missing fields | Invalid fields |`,
        `|---|---|---|---|---|`,
        ...manifest.map((m) => `| ${GAME_DISPLAY_NAMES[m.game as never]} | ${m.workbook ?? '—'} | ${m.cards} | ${m.missingFields} | ${m.invalidFields} |`),
        ``,
        `## Instructions`,
        `Each workbook has an **Instructions** sheet. Fill only the yellow "… Arabic" columns; keep {player} placeholders, he/she switches {player:…|…} and ___ blanks exactly as required; Arabic only (never Armenian). Grey cells are existing valid translations — leave them. Return the completed workbook unchanged otherwise (same file, same Card IDs, same Source hash).`,
        ``,
        `Import back (laptop): /admin → Excel import → Arabic translations → choose the file → preview → backup → apply. Or: \`pnpm translations:real import <file>\` (preview only).`,
      ];
      writeFileSync(join(out, 'SUMMARY.md'), lines.join('\n'));
      console.log(`\nExported to ${out}`);
      for (const m of manifest) console.log(`  ${m.game}: ${m.workbook ?? '(nothing missing)'} · ${m.cards} cards · ${m.missingFields} missing · ${m.invalidFields} invalid`);
      return;
    }
    if (!file) throw new Error('import needs a workbook path');
    const preview = await previewTranslationImport(conn, readFileSync(file));
    console.log(`PREVIEW (read-only) ${basename(file)} · ${preview.game}: rows ${preview.totals.rows} · new fields ${preview.totals.newFields} · updated ${preview.totals.updatedFields} · unchanged ${preview.totals.unchangedFields} · still missing ${preview.totals.stillMissing} · errors ${preview.totals.errors} (stale ${preview.totals.staleRows})`);
    for (const p of preview.problems) console.log(`  problem: ${p}`);
    for (const r of preview.rows.filter((x) => x.issues.length).slice(0, 50)) console.log(`  row ${r.row} ${r.cardId}: ${r.issues.join(' · ')}`);
    if (!process.argv.includes('--apply')) return;
    const backup = arg('--backup');
    if (!backup) throw new Error('--backup <folder> (a verified backup made just now) is required');
    const check = await verifyBackupCurrent(conn, backup, ['cards']);
    if (!check.ok) throw new Error(`backup check failed: ${check.reason}`);
    const r = await applyTranslationImport(conn, preview, { confirmDatabase: arg('--confirm') ?? '', allowUpdates: process.argv.includes('--allow-updates') });
    console.log(`APPLIED: ${r.written} card(s) updated · ${r.skippedUpdates} skipped (existing translations; use --allow-updates)`);
  } finally {
    await conn.close();
  }
}
main().catch((e: unknown) => {
  console.error(`translations FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
