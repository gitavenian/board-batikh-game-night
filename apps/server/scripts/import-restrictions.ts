/**
 * Private restriction import (protected, laptop only). Preview by default; COUNTS ONLY are printed —
 * never player names, keys, topics or card text.
 *
 *   pnpm import:restrictions <file.json>
 *   pnpm import:restrictions <file.json> --apply --confirm <database> --fingerprint <from the preview> \
 *        --backup <folder> [--allow-updates]
 *
 * `--apply` needs a backup folder (pnpm db:backup, made just before) that is verified and current for
 * the restrictions, players and cards collections (P2-6, 2026-12-13); otherwise nothing is written.
 * The file uses Board Batikh's neutral restriction format (see restriction.service.ts) and must live in
 * the git-ignored private folder. Real assignments are imported only with the owner's approval.
 */
import { readFileSync } from 'node:fs';
import { registerModels } from '../src/database/models';
import { runRestrictionImport } from '../src/modules/selection/restriction-import';
import { connectTarget } from './connect-target';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file || file.startsWith('--')) throw new Error('usage: pnpm import:restrictions <file.json> [--apply --confirm <database> --fingerprint <fp> --backup <folder>]');
  const input: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: 'import:restrictions' });
  try {
    registerModels(conn);
    await runRestrictionImport(conn, input, {
      apply: process.argv.includes('--apply'),
      confirm: arg('--confirm'),
      fingerprint: arg('--fingerprint'),
      allowUpdates: process.argv.includes('--allow-updates'),
      backup: arg('--backup'),
    }, (line) => console.log(line));
  } finally {
    await conn.close();
  }
}
main().catch((e: unknown) => {
  console.error(`import:restrictions FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
