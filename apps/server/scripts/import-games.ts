/**
 * Game + sticker import (same procedure as the player import).
 *
 *   pnpm import:games                      preview against board_batikh_dev (synthetic), read-only
 *   pnpm import:games:real                 preview against board_batikh (real), read-only
 *   pnpm import:games:real --apply --confirm board_batikh [--allow-updates]
 *
 * Optional first argument: the input file (default docs/import/games.real.json, git-ignored).
 * Optional "champion": { "sticker": "<path>" } → the single global Settings record (not a Game).
 * Preview never writes and never creates the database.
 */
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import type { Connection } from 'mongoose';
import sharp from 'sharp';
import { inspectIndexes } from '../src/database/index-verification';
import { registerModels } from '../src/database/models';
import { applyGameImport, planGameImport, type GameImportFile, type GameImportPlan, type StickerInfo } from '../src/modules/content/import/game-import';
import { connectTarget } from './connect-target';

const REPO_ROOT = join(__dirname, '..', '..', '..');

const stickerText = (st: StickerInfo | null, photoAction: string) =>
  st
    ? `${st.inputWidth}×${st.inputHeight} ${st.inputSize} B → ${st.width}×${st.height} WebP ${st.size} B α=${st.hasAlpha} sha ${st.sha256.slice(0, 12)}… (${photoAction})`
    : '(none)';

function printPlan(plan: GameImportPlan, existingCount: number, fileArg: string): void {
  console.log(`\nTarget: ${plan.database} (${existingCount} existing game(s)) · file: ${fileArg}\n`);
  const detail = (changes: { field: string; from: unknown; to: unknown }[], issues: string[]) => {
    for (const c of changes) console.log(`            change ${c.field}: ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`);
    for (const i of issues) console.log(`            ✗ ${i}`);
  };
  for (const r of plan.rows) {
    console.log(`${r.action.toUpperCase().padEnd(9)} ${r.key.padEnd(10)} "${r.displayName}" · sticker ${stickerText(r.sticker, r.photoAction)}`);
    detail(r.changes, r.issues);
  }
  const ch = plan.champion;
  if (ch) {
    console.log(`${ch.action.toUpperCase().padEnd(9)} ${'settings'.padEnd(10)} "global" · Night champion sticker ${stickerText(ch.sticker, ch.photoAction)}`);
    detail(ch.changes, ch.issues);
  }
  for (const w of plan.warnings) console.log(`warning: ${w}`);
  for (const e of plan.errors) console.log(`ERROR: ${e}`);
  const s = plan.summary;
  console.log(
    `\ngames: ${s.create} create · ${s.update} update · ${s.unchanged} unchanged · ${s.blocked} blocked · ` +
      `sticker photos: ${s.stickersNew} new, ${s.stickersReused} reused · global settings: ${s.settings} · ${plan.ready ? 'READY' : 'NOT ready'}`,
  );
}

/** READ-ONLY totals: what the database holds now, and what it will hold after this import. */
async function printTotals(conn: Connection, plan: GameImportPlan): Promise<void> {
  registerModels(conn);
  const count = (c: string, q: object = {}) => conn.db!.collection(c).countDocuments(q);
  const report = await inspectIndexes(conn);
  const req = report.results.length;
  const ok = report.results.filter((r) => r.status === 'ok').length;
  const missing = report.results
    .filter((r) => r.status === 'missing')
    .map((r) => `${r.required.collection} ${JSON.stringify(r.required.keys)}${r.required.unique ? ' unique' : ''}`);
  const bad = report.results.some((r) => r.status === 'misconfigured');
  const s = plan.summary;
  const now = {
    players: await count('players'),
    avatars: await count('photos', { kind: 'avatar' }),
    stickers: await count('photos', { kind: 'sticker' }),
    photos: await count('photos'),
    games: await count('games'),
    settings: await count('settings'),
  };
  console.log(`\nDatabase ${plan.database}: now → after apply (a replaced sticker that becomes unused is removed on apply)`);
  console.log(`  players         ${now.players} → ${now.players} (not touched)`);
  console.log(`  avatar photos   ${now.avatars} → ${now.avatars} (not touched)`);
  console.log(`  sticker photos  ${now.stickers} → ${now.stickers + s.stickersNew}`);
  console.log(`  all photos      ${now.photos} → ${now.photos + s.stickersNew}`);
  console.log(`  games           ${now.games} → ${now.games + s.create}`);
  console.log(`  settings        ${now.settings} → ${now.settings + (s.settings === 'create' ? 1 : 0)}`);
  console.log(
    `  indexes         ${ok}/${req} required present → ${req}/${req}` +
      (missing.length ? ` (apply creates: ${missing.join(', ')})` : '') +
      (bad ? ' ⚠ a misconfigured index blocks apply' : ''),
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const allowUpdates = args.includes('--allow-updates');
  const confirmAt = args.indexOf('--confirm');
  const confirm = confirmAt >= 0 ? args[confirmAt + 1] : undefined;
  const fileArg = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--confirm') ?? 'docs/import/games.real.json';
  const file = JSON.parse(await readFile(isAbsolute(fileArg) ? fileArg : resolve(REPO_ROOT, fileArg), 'utf8')) as GameImportFile;
  if (apply && !confirm) throw new Error('--apply needs --confirm <database name> (e.g. --confirm board_batikh)');

  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: apply ? 'import:games (APPLY)' : 'import:games (preview, read-only)' });
  try {
    const existingCount = await conn.db!.collection('games').countDocuments();
    const plan = await planGameImport(
      conn,
      file,
      (p) => readFile(isAbsolute(p) ? p : resolve(REPO_ROOT, p)),
      async (data) => {
        const m = await sharp(data).metadata();
        return { width: m.width ?? 0, height: m.height ?? 0 };
      },
    );
    console.log(apply ? '\nAPPLY — writing after the plan below' : '\nREAD-ONLY PREVIEW — nothing is written');
    printPlan(plan, existingCount, fileArg);
    await printTotals(conn, plan);
    if (!apply) {
      process.exitCode = plan.ready ? 0 : 2;
      return;
    }
    const r = await applyGameImport(conn, plan, { confirmDatabase: confirm!, allowUpdates });
    console.log(
      `\nAPPLIED to ${plan.database}: created ${r.created.length}, updated ${r.updated.length}, unchanged ${r.unchanged.length}, updates skipped (no --allow-updates) ${r.skippedUpdates.length} · ` +
        `stickers created ${r.stickersCreated}, reused ${r.stickersReused}, orphans removed ${r.orphansRemoved} · settings ${r.settings} · verified ${r.verified.length}`,
    );
    if (r.failed) {
      console.error(`FAILED at "${r.failed.key}": ${r.failed.error}\nNothing after it was written. Fix the cause and run the same command again — it continues safely.`);
      process.exitCode = 1;
    }
  } finally {
    await conn.close();
  }
}

main().catch((error: unknown) => {
  console.error(`import:games FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
