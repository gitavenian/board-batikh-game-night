/**
 * Content (packs + cards) import from the Board-Batikh Excel workbooks — same procedure as the
 * player and game imports.
 *
 *   pnpm import:content                    preview against board_batikh_dev (synthetic), read-only
 *   pnpm import:content:real               preview against board_batikh (real), read-only
 *   pnpm import:content:real --apply --confirm board_batikh [--allow-updates]
 *
 * Optional file arguments (default: docs/import/Board-Batikh-{CAH,EAY,Herd,Meme}.xlsx, git-ignored).
 * Only files named Board-Batikh-<Game>.xlsx are accepted. The workbooks are read, never modified.
 * Output shows IDs, pack names, counts and field NAMES — never card text.
 */
import { readFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import type { GameKey } from '@board-batikh/shared';
import type { Connection } from 'mongoose';
import { inspectIndexes } from '../src/database/index-verification';
import { registerModels } from '../src/database/models';
import { applyContentImport, planContentImport, type ContentImportPlan, type ContentWorkbookInput } from '../src/modules/content/import/content-apply';
import { connectTarget } from './connect-target';

const REPO_ROOT = join(__dirname, '..', '..', '..');
const DEFAULT_FILES = ['CAH', 'EAY', 'Herd', 'Meme'].map((g) => `docs/import/Board-Batikh-${g}.xlsx`);
const GAME_BY_NAME: Record<string, GameKey> = { cah: 'cah', eay: 'eay', herd: 'herd', meme: 'meme', quiplash: 'quiplash', fishy: 'fishy', 'sounds-fishy': 'fishy', wavelength: 'wavelength' };

function gameOf(file: string): GameKey {
  const m = /^Board-Batikh-([A-Za-z]+(?:-[A-Za-z]+)?)\.xlsx$/.exec(basename(file));
  const game = m ? GAME_BY_NAME[m[1]!.toLowerCase()] : undefined;
  if (!game) throw new Error(`"${basename(file)}" is not a Board-Batikh-<Game>.xlsx workbook — refused`);
  return game;
}

function printPlan(plan: ContentImportPlan): void {
  const totals = { packs: 0, enabled: 0, disabled: 0, new: 0, updated: 0, unchanged: 0, errors: 0, duplicates: 0, photos: 0 };
  for (const wb of plan.workbooks) {
    const p = wb.preview;
    console.log(`\n== ${wb.file} (${wb.game}) ${p.ready ? '' : '— NOT ready'}`);
    for (const r of p.packs) {
      const res = r.result;
      const info = res
        ? `${res.kind === 'photos' ? 'photos' : res.language} · ${res.style} · ${res.enabled ? 'enabled' : 'DISABLED'}${res.credit ? ` · credit "${res.credit}"` : ''}${res.license ? ` · license "${res.license}"` : ''}`
        : '';
      console.log(`  ${r.status.toUpperCase().padEnd(9)} pack "${r.name}" ${info}${r.sourceName ? `  (workbook name "${r.sourceName}")` : ''}`);
      for (const c of r.changes) console.log(`            change ${c.field}: ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`);
      for (const i of r.issues) console.log(`            ✗ row ${r.row}: ${i}`);
      totals.packs += r.result ? 1 : 0;
      if (res) totals[res.enabled ? 'enabled' : 'disabled'] += 1;
    }
    for (const [sheet, s] of Object.entries(p.summary.sheets)) {
      const tones = new Map<string, number>();
      for (const c of p.cards.filter((x) => x.sheet === sheet)) tones.set(c.data.tone ?? '(none)', (tones.get(c.data.tone ?? '(none)') ?? 0) + 1);
      console.log(`  sheet "${sheet}": ${s.new} new · ${s.updated} updated · ${s.unchanged} unchanged · ${s.errors} errors · tones ${[...tones].map(([t, n]) => `${t} ${n}`).join(', ')}`);
    }
    for (const c of p.cards.filter((x) => x.status === 'updated')) console.log(`  UPDATE ${c.cardId}: ${c.changes.map((ch) => ch.field).join(', ')}`);
    const errorRows = p.cards.filter((x) => x.status === 'error');
    for (const c of errorRows.slice(0, 50)) console.log(`  ✗ ${c.sheet} row ${c.row} ${c.cardId}: ${c.issues.join(' | ')}`);
    if (errorRows.length > 50) console.log(`  … ${errorRows.length - 50} more error rows`);
    if (p.skippedSheets.length) console.log(`  skipped (not playable): ${p.skippedSheets.map((s) => `"${s.sheet}" ${s.rows} rows`).join(' · ')}`);
    if (p.ignoredColumns.length) console.log(`  not stored: ${p.ignoredColumns.map((c) => `"${c.sheet}": ${c.columns.join(', ')}`).join(' · ')}`);
    for (const r of p.renamedPacks) console.log(`  pack name normalized: "${r.from}" → "${r.to}"`);
    if (p.summary.untouchedExisting) console.log(`  existing cards not in this workbook (left unchanged): ${p.summary.untouchedExisting}`);
    for (const w of p.warnings) console.log(`  warning: ${w}`);
    totals.new += p.summary.totals.new;
    totals.updated += p.summary.totals.updated;
    totals.unchanged += p.summary.totals.unchanged;
    totals.errors += p.summary.totals.errors + p.summary.packs.errors;
    totals.duplicates += p.cards.filter((c) => c.issues.some((i) => i.includes('appears more than once'))).length;
    totals.photos += p.cards.filter((c) => c.cardType === 'photo').length;
  }
  for (const e of plan.errors) console.log(`ERROR: ${e}`);
  console.log(
    `\nTOTAL: packs ${totals.packs} (${totals.enabled} enabled, ${totals.disabled} disabled) · cards ${totals.new} new, ${totals.updated} updated, ${totals.unchanged} unchanged · ` +
      `errors ${totals.errors} · duplicate card IDs ${totals.duplicates} · meme photos imported ${totals.photos} · ${plan.ready ? 'READY' : 'NOT ready'}`,
  );
}

/** READ-ONLY: what the database holds now, and what it will hold after this import. */
async function printTotals(conn: Connection, plan: ContentImportPlan): Promise<void> {
  registerModels(conn);
  const count = (c: string, q: object = {}) => conn.db!.collection(c).countDocuments(q);
  const newPacks = plan.workbooks.reduce((n, w) => n + w.preview.summary.packs.new, 0);
  const newCards = plan.workbooks.reduce((n, w) => n + w.preview.summary.totals.new, 0);
  const now = {
    players: await count('players'),
    avatars: await count('photos', { kind: 'avatar' }),
    stickers: await count('photos', { kind: 'sticker' }),
    games: await count('games'),
    settings: await count('settings'),
    packs: await count('packs'),
    cards: await count('cards'),
    seen: await count('seens'),
    asked: await count('askeds'),
  };
  console.log(`\nDatabase ${plan.database}: now → after apply`);
  for (const [k, v] of Object.entries(now)) {
    const after = k === 'packs' ? v + newPacks : k === 'cards' ? v + newCards : v;
    console.log(`  ${k.padEnd(15)} ${v} → ${after}${after === v ? ' (not touched)' : ''}`);
  }
  const report = await inspectIndexes(conn);
  const ok = report.results.filter((r) => r.status === 'ok').length;
  const missing = report.results.filter((r) => r.status === 'missing').map((r) => `${r.required.collection} ${JSON.stringify(r.required.keys)}${r.required.unique ? ' unique' : ''}`);
  const bad = report.results.filter((r) => r.status === 'misconfigured').map((r) => `${r.required.collection} ${JSON.stringify(r.required.keys)}`);
  console.log(`  indexes         ${ok}/${report.results.length} required present${missing.length ? ` · apply creates: ${missing.join(', ')}` : ''}${bad.length ? ` · ⚠ misconfigured (blocks apply): ${bad.join(', ')}` : ''}`);
  for (const e of report.extra) console.log(`  extra index (not required any more, left in place — never dropped automatically): ${e.collection} ${e.index.name} ${JSON.stringify(e.index.key)}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const allowUpdates = args.includes('--allow-updates');
  const confirmAt = args.indexOf('--confirm');
  const confirm = confirmAt >= 0 ? args[confirmAt + 1] : undefined;
  const fileArgs = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--confirm');
  const files = fileArgs.length ? fileArgs : DEFAULT_FILES;
  if (apply && !confirm) throw new Error('--apply needs --confirm <database name> (e.g. --confirm board_batikh)');
  const inputs: ContentWorkbookInput[] = [];
  for (const f of files) {
    const game = gameOf(f);
    inputs.push({ file: basename(f), game, data: new Uint8Array(await readFile(isAbsolute(f) ? f : resolve(REPO_ROOT, f))) });
  }

  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: apply ? 'import:content (APPLY)' : 'import:content (preview, read-only)' });
  try {
    const plan = await planContentImport(conn, inputs);
    console.log(apply ? '\nAPPLY — writing after the plan below' : '\nREAD-ONLY PREVIEW — nothing is written');
    printPlan(plan);
    await printTotals(conn, plan);
    if (!apply) {
      process.exitCode = plan.ready ? 0 : 2;
      return;
    }
    const r = await applyContentImport(conn, plan, { confirmDatabase: confirm!, allowUpdates });
    console.log(
      `\nAPPLIED to ${plan.database}: packs ${JSON.stringify(r.packs)} · cards ${JSON.stringify(r.cards)} · ` +
        `updates skipped (no --allow-updates) ${r.skippedUpdates.length} · verified ${r.verifiedPacks} packs, ${r.verifiedCards} cards`,
    );
    if (r.failed) {
      console.error(`FAILED in ${r.failed.file} at ${r.failed.key}: ${r.failed.error}\nEverything before it was written completely. Fix the cause and run the same command again — it continues safely.`);
      process.exitCode = 1;
    }
  } finally {
    await conn.close();
  }
}

main().catch((error: unknown) => {
  console.error(`import:content FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
