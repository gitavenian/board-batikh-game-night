/**
 * Private restriction import (protected, laptop only). Preview by default; COUNTS ONLY are printed —
 * never player names, keys, topics or card text.
 *
 *   pnpm import:restrictions <file.json>
 *   pnpm import:restrictions <file.json> --apply --confirm <database> --fingerprint <from the preview> [--allow-updates]
 *
 * The file uses Board Batikh's neutral restriction format (see restriction.service.ts) and must live in
 * the git-ignored private folder. Real assignments are imported only with the owner's approval.
 */
import { readFileSync } from 'node:fs';
import { registerModels } from '../src/database/models';
import { RestrictionService } from '../src/modules/selection/restriction.service';
import { connectTarget } from './connect-target';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file || file.startsWith('--')) throw new Error('usage: pnpm import:restrictions <file.json> [--apply --confirm <database> --fingerprint <fp>]');
  const input: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: 'import:restrictions' });
  try {
    registerModels(conn);
    const service = new RestrictionService(conn.models.Restriction as never, conn.models.Player as never, conn.models.Card as never);
    const p = await service.previewImport(input);
    console.log(`PREVIEW (read-only): new ${p.counts.new} · changed ${p.counts.changed} · unchanged ${p.counts.unchanged} · existing not in file ${p.counts.untouchedExisting} (never deleted) · by kind ${JSON.stringify(p.counts.byKind)}`);
    console.log(`issues ${p.issues.length} · warnings ${p.warnings.length}${p.ok ? '' : ' — NOT READY'}`);
    if (!process.argv.includes('--apply')) {
      if (p.ok) console.log(`fingerprint: ${p.fingerprint}`);
      return;
    }
    if (arg('--confirm') !== conn.db!.databaseName) throw new Error('--confirm must name the connected database');
    const r = await service.applyImport(input, { fingerprint: arg('--fingerprint') ?? '', allowUpdates: process.argv.includes('--allow-updates') });
    console.log(`APPLIED: created ${r.created} · updated ${r.updated} · unchanged ${r.unchanged}`);
  } finally {
    await conn.close();
  }
}
main().catch((e: unknown) => {
  console.error(`import:restrictions FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
