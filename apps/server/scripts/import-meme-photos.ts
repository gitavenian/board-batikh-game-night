/**
 * What Do You Meme PHOTO import (same procedure as the other imports).
 *
 *   pnpm import:meme-photos [manifest]                 preview against board_batikh_dev, read-only
 *   pnpm import:meme-photos:real [manifest]            preview against board_batikh, read-only
 *   … --html [file]                                    also write a local visual preview page (git-ignored docs/)
 *   pnpm import:meme-photos:real --apply --confirm board_batikh [--allow-updates] [--enable-packs]
 *
 * manifest: manifest.json or manifest.csv of the approved photo archive (default
 * docs/import/Board-Batikh-Meme-Photos/manifest.json). Image paths are relative to the manifest's
 * folder (also looked up in its general/ and personal/ subfolders). Approved/rejected IDs come from
 * docs/import/Board-Batikh-Meme.xlsx (--workbook <file> to change). Nothing is ever written to the
 * archive or the workbook. Photo packs are enabled only with --enable-packs (and only when not empty).
 */
import { existsSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { applyMemePhotoImport, approvalsFromWorkbook, parseMemePhotoManifest, planMemePhotoImport, type MemePhotoPlan } from '../src/modules/content/import/meme-photo-import';
import { readWorkbook } from '../src/modules/content/import/workbook-reader';
import { connectTarget } from './connect-target';

const REPO_ROOT = join(__dirname, '..', '..', '..');
const DEFAULT_MANIFEST = 'docs/import/Board-Batikh-Meme-Photos/manifest.json';
const DEFAULT_WORKBOOK = 'docs/import/Board-Batikh-Meme.xlsx';
const DEFAULT_HTML = 'docs/import/meme-photo-preview.html';
const abs = (p: string) => (isAbsolute(p) ? p : resolve(REPO_ROOT, p));
const argValue = (args: string[], flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1] : undefined;
};

function printPlan(plan: MemePhotoPlan): void {
  for (const r of plan.rows) {
    const img = r.input && r.stored ? `${r.input.format} ${r.input.width}×${r.input.height} ${r.input.bytes} B → ${r.stored.width}×${r.stored.height} WebP ${r.stored.size} B (${r.stored.mode}) sha ${r.stored.sha256.slice(0, 12)}…` : '(no image)';
    console.log(`${r.action.toUpperCase().padEnd(9)} ${r.cardId.padEnd(10)} ${r.pack.replace('What Do You Meme - Photos - ', '').padEnd(8)} ${img} · photo ${r.photoAction}${r.enabled ? '' : ' · card disabled'}`);
    for (const i of r.issues) console.log(`            ✗ ${i}`);
  }
  for (const w of plan.warnings) console.log(`warning: ${w}`);
  for (const e of plan.errors) console.log(`ERROR: ${e}`);
  const s = plan.summary;
  console.log(`\nphotos: ${s.create} create · ${s.update} update · ${s.unchanged} unchanged · ${s.blocked} blocked · images ${s.photosNew} new, ${s.photosReused} reused · ${plan.ready ? 'READY' : 'NOT ready'}`);
  console.log(`photo packs: stay DISABLED unless --enable-packs${plan.packsEnableable.length ? ` (would enable: ${plan.packsEnableable.join(', ')})` : ' (none would be enabled)'}`);
}

function writeHtml(plan: MemePhotoPlan, sourceOf: Map<string, string>, out: string): void {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const cards = plan.rows
    .map((r) => {
      const src = sourceOf.get(r.cardId);
      const img = src ? `<img loading="lazy" src="${esc(pathToFileURL(src).href)}" alt="${esc(r.cardId)}">` : '<div class="none">no image</div>';
      const info = r.stored ? `${r.stored.width}×${r.stored.height} · ${Math.round(r.stored.size / 1024)} KB · ${r.stored.mode}` : '';
      return `<figure class="${r.action}">${img}<figcaption><b>${esc(r.cardId)}</b> · ${esc(r.pack.replace('What Do You Meme - Photos - ', ''))} · ${r.action}<br>${esc(info)}${r.issues.map((i) => `<br><span class="bad">✗ ${esc(i)}</span>`).join('')}</figcaption></figure>`;
    })
    .join('\n');
  const s = plan.summary;
  writeFileSync(
    out,
    `<!doctype html><meta charset="utf-8"><title>Meme photo import preview (private)</title>
<style>body{font:14px system-ui;background:#111;color:#eee;margin:16px}figure{display:inline-block;width:260px;margin:6px;vertical-align:top;background:#1c1c1c;padding:6px;border-radius:6px}
img{width:100%;aspect-ratio:4/3;object-fit:contain;background:#000}.blocked{outline:2px solid #e33}.bad{color:#f77}.none{height:180px;display:grid;place-items:center;color:#888}</style>
<h1>Meme photo import — READ-ONLY preview (${esc(plan.database)})</h1>
<p>${s.create} create · ${s.update} update · ${s.unchanged} unchanged · ${s.blocked} blocked · ${plan.ready ? 'READY' : 'NOT ready'} — photo packs stay disabled unless enabled explicitly. Private file: do not share.</p>
${cards}`,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const confirm = argValue(args, '--confirm');
  const workbookPath = abs(argValue(args, '--workbook') ?? DEFAULT_WORKBOOK);
  const htmlOut = args.includes('--html') ? abs(argValue(args, '--html') ?? DEFAULT_HTML) : null;
  const flagValues = new Set(['--confirm', '--workbook', '--html'].map((f) => argValue(args, f)).filter(Boolean));
  const manifestArg = args.find((a) => !a.startsWith('--') && !flagValues.has(a)) ?? DEFAULT_MANIFEST;
  const manifestPath = abs(manifestArg);
  if (apply && !confirm) throw new Error('--apply needs --confirm <database name> (e.g. --confirm board_batikh)');
  if (!existsSync(manifestPath)) {
    console.log(`No photo manifest at ${manifestArg}.\nSupply the approved archive Board-Batikh-Meme-Photos.zip (146 approved General WebP + manifest.json/csv + credits.md),\nextract it so that ${DEFAULT_MANIFEST} exists, and run the preview again. Nothing was read from the database.`);
    process.exitCode = 2;
    return;
  }
  const format = extname(manifestPath).toLowerCase() === '.csv' ? 'csv' : 'json';
  const rows = parseMemePhotoManifest(await readFile(manifestPath, 'utf8'), format);
  const approvals = approvalsFromWorkbook(await readWorkbook(await readFile(workbookPath)));
  const baseDir = dirname(manifestPath);
  const sourceOf = new Map<string, string>();
  const locate = (file: string) => [join(baseDir, file), join(baseDir, 'general', file), join(baseDir, 'personal', file)].find((p) => existsSync(p));

  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: apply ? 'import:meme-photos (APPLY)' : 'import:meme-photos (preview, read-only)' });
  try {
    const plan = await planMemePhotoImport(conn, rows, {
      approvals,
      loadFile: async (file) => {
        const p = locate(file);
        if (!p) throw new Error('not found');
        const row = rows.find((r) => r.file === file);
        if (row) sourceOf.set(row.cardId, p);
        return readFile(p);
      },
      imageInfo: async (data) => {
        const m = await sharp(data).metadata();
        return { width: m.width ?? 0, height: m.height ?? 0, format: m.format ?? '?' };
      },
    });
    console.log(apply ? '\nAPPLY — writing after the plan below' : '\nREAD-ONLY PREVIEW — nothing is written');
    console.log(`manifest: ${manifestArg} (${rows.length} rows) · workbook approvals: ${approvals.approved.size} approved, ${approvals.rejected.size} rejected\n`);
    printPlan(plan);
    if (htmlOut) {
      writeHtml(plan, sourceOf, htmlOut);
      console.log(`visual preview written (private, local only): ${htmlOut}`);
    }
    if (!apply) {
      process.exitCode = plan.ready ? 0 : 2;
      return;
    }
    const r = await applyMemePhotoImport(conn, plan, { confirmDatabase: confirm!, allowUpdates: args.includes('--allow-updates'), enablePacks: args.includes('--enable-packs') });
    console.log(
      `\nAPPLIED to ${plan.database}: created ${r.created.length}, updated ${r.updated.length}, unchanged ${r.unchanged.length}, updates skipped ${r.skippedUpdates.length} · ` +
        `photos created ${r.photosCreated}, reused ${r.photosReused}, orphans removed ${r.orphansRemoved} · packs enabled: ${r.packsEnabled.join(', ') || 'none'} · verified ${r.verified}`,
    );
    if (r.failed) {
      console.error(`FAILED at ${r.failed.cardId}: ${r.failed.error}\nNothing after it was written. Fix the cause and run the same command again — it continues safely.`);
      process.exitCode = 1;
    }
  } finally {
    await conn.close();
  }
}

main().catch((error: unknown) => {
  console.error(`import:meme-photos FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
