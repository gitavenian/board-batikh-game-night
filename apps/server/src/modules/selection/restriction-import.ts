import type { Connection } from 'mongoose';
import { verifyBackupCurrent } from '../../database/backup';
import { RestrictionService, type RestrictionPreview } from './restriction.service';

/**
 * The protected restriction import flow used by `pnpm import:restrictions` (laptop only). Preview is
 * the default and needs nothing else. `--apply` additionally needs the connected database's name
 * (`--confirm`), the preview's fingerprint and — since P2-6 (2026-12-13) — a backup folder made just
 * before (`--backup <dir>`) that is VERIFIED (files match their manifest) and CURRENT for every
 * collection the import reads or writes (same check as the admin destructive operations).
 *
 * Output is COUNTS ONLY (never player names, keys, topics or card text); refusal reasons are generic.
 */
export interface RestrictionImportArgs {
  apply: boolean;
  confirm?: string;
  fingerprint?: string;
  allowUpdates?: boolean;
  backup?: string;
}

export interface RestrictionImportResult {
  preview: RestrictionPreview;
  applied: { created: number; updated: number; unchanged: number } | null;
}

/** Collections an apply touches: writes restrictions; resolves players and cards (their ids are stored). */
export function restrictionImportCollections(conn: Connection): string[] {
  return ['Restriction', 'Player', 'Card'].map((model) => conn.model(model).collection.collectionName);
}

export async function runRestrictionImport(conn: Connection, input: unknown, args: RestrictionImportArgs, log: (line: string) => void): Promise<RestrictionImportResult> {
  const service = new RestrictionService(conn.model('Restriction') as never, conn.model('Player') as never, conn.model('Card') as never);
  const p = await service.previewImport(input);
  log(`PREVIEW (read-only): new ${p.counts.new} · changed ${p.counts.changed} · unchanged ${p.counts.unchanged} · existing not in file ${p.counts.untouchedExisting} (never deleted) · by kind ${JSON.stringify(p.counts.byKind)}`);
  log(`issues ${p.issues.length} · warnings ${p.warnings.length}${p.ok ? '' : ' — NOT READY'}`);
  if (!args.apply) {
    if (p.ok) log(`fingerprint: ${p.fingerprint}`);
    return { preview: p, applied: null };
  }
  if (args.confirm !== conn.db!.databaseName) throw new Error('--confirm must name the connected database');
  if (!args.backup) throw new Error('--apply needs --backup <folder>: a verified backup of this database made just now (pnpm db:backup)');
  const check = await verifyBackupCurrent(conn, args.backup, restrictionImportCollections(conn));
  if (!check.ok) throw new Error(`backup check failed: ${check.reason} — nothing applied`);
  const r = await service.applyImport(input, { fingerprint: args.fingerprint ?? '', allowUpdates: !!args.allowUpdates });
  log(`APPLIED: created ${r.created} · updated ${r.updated} · unchanged ${r.unchanged}`);
  return { preview: p, applied: r };
}
