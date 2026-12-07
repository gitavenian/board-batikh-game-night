/**
 * Player + avatar import (owner-approved procedure, 2026-12-07).
 *
 *   pnpm import:players                      preview against board_batikh_dev (synthetic), read-only
 *   pnpm import:players:real                 preview against board_batikh (real), read-only
 *   pnpm import:players:real --apply --confirm board_batikh [--allow-updates]
 *                                            write — only after owner approval of the preview
 *
 * Optional first argument: the private input file (default docs/import/players.real.json).
 * Preview never writes and never creates the database. --apply requires --confirm <database name>
 * matching the connected database; existing players are only changed with --allow-updates.
 */
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { applyPlayerImport, planPlayerImport, type PlayerImportFile, type PlayerImportPlan } from '../src/modules/players/import/player-import';
import { connectTarget } from './connect-target';

const REPO_ROOT = join(__dirname, '..', '..', '..');

function printPlan(plan: PlayerImportPlan, existingCount: number, fileArg: string): void {
  console.log(`\nTarget: ${plan.database} (${existingCount} existing player(s)) · file: ${fileArg}\n`);
  for (const r of plan.rows) {
    const av = r.avatar ? `${r.avatar.width}×${r.avatar.height} WebP ${r.avatar.size} B sha ${r.avatar.sha256.slice(0, 12)}… (${r.photoAction})` : '(none)';
    console.log(
      `${r.action.toUpperCase().padEnd(9)} ${r.key.padEnd(8)} en=${r.names.en} · ar=${r.names.ar ?? '—'} · hy=${r.names.hy ?? '—'} · ${r.pronoun ?? '?'} · ` +
        `${r.color}${r.colorName ? ` ${r.colorName}` : ''} · active=${r.active} · admin=${r.isAdmin} · avatar ${av}`,
    );
    for (const c of r.changes) console.log(`            change ${c.field}: ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`);
    for (const n of r.needsOwnerInput) console.log(`            needs owner input: ${n}`);
    for (const i of r.issues) console.log(`            ✗ ${i}`);
  }
  for (const w of plan.warnings) console.log(`warning: ${w}`);
  for (const e of plan.errors) console.log(`ERROR: ${e}`);
  const s = plan.summary;
  console.log(
    `\nplayers: ${s.create} create · ${s.update} update · ${s.unchanged} unchanged · ${s.blocked} blocked · avatar photos: ${s.photosNew} new, ${s.photosReused} reused · ${plan.ready ? 'READY' : 'NOT ready'}`,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const allowUpdates = args.includes('--allow-updates');
  const confirmAt = args.indexOf('--confirm');
  const confirm = confirmAt >= 0 ? args[confirmAt + 1] : undefined;
  const fileArg = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--confirm') ?? 'docs/import/players.real.json';
  const file = JSON.parse(await readFile(isAbsolute(fileArg) ? fileArg : resolve(REPO_ROOT, fileArg), 'utf8')) as PlayerImportFile;

  if (apply && !confirm) throw new Error('--apply needs --confirm <database name> (e.g. --confirm board_batikh)');
  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: apply ? 'import:players (APPLY)' : 'import:players (preview, read-only)' });
  try {
    const existingCount = await conn.db!.collection('players').countDocuments();
    const plan = await planPlayerImport(conn, file, (p) => readFile(isAbsolute(p) ? p : resolve(REPO_ROOT, p)));
    console.log(apply ? '\nAPPLY — writing after the plan below' : '\nREAD-ONLY PREVIEW — nothing is written');
    printPlan(plan, existingCount, fileArg);
    if (!apply) {
      process.exitCode = plan.ready ? 0 : 2;
      return;
    }
    const result = await applyPlayerImport(conn, plan, { confirmDatabase: confirm!, allowUpdates });
    console.log(
      `\nAPPLIED to ${plan.database}: created ${result.created.length}, updated ${result.updated.length}, unchanged ${result.unchanged.length}, ` +
        `updates skipped (no --allow-updates) ${result.skippedUpdates.length} · photos created ${result.photosCreated}, reused ${result.photosReused}, orphans removed ${result.orphansRemoved} · verified ${result.verified.length}`,
    );
    if (result.failed) {
      console.error(`FAILED at "${result.failed.key}": ${result.failed.error}\nNothing after it was written. Fix the cause and run the same command again — it continues safely.`);
      process.exitCode = 1;
    }
  } finally {
    await conn.close();
  }
}

main().catch((error: unknown) => {
  console.error(`import:players FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
