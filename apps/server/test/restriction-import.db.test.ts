import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createBackup } from '../src/database/backup';
import { registerModels } from '../src/database/models';
import { restrictionImportCollections, runRestrictionImport } from '../src/modules/selection/restriction-import';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/**
 * P2-6 (2026-12-13): `pnpm import:restrictions --apply` needs a VERIFIED and CURRENT backup (same check
 * as the admin destructive operations). Preview stays the default and needs none. SYNTHETIC players,
 * cards and rules in a throwaway board_batikh_test_* database only.
 */
const mongoUp = inject('mongoAvailable');

describe.skipIf(!mongoUp)('restriction import apply needs a current verified backup (throwaway DB)', () => {
  let conn: mongoose.Connection;
  const root = mkdtempSync(join(tmpdir(), 'bb-restriction-import-'));
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);
  const file = {
    format: 'board-batikh-restrictions',
    version: 1,
    topics: [{ topic: 'synthetic-topic', players: ['syn-b'] }],
    cards: [{ game: 'cah', cardId: 'SY-RB01', text: '{player} synthetic ___', notNamed: ['syn-c'] }],
    pairs: [['syn-a', 'syn-c']],
  };

  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    await Promise.all(Object.values(conn.models).map((x) => x.init()));
    const m = conn.models;
    for (const [i, key] of ['syn-a', 'syn-b', 'syn-c'].entries()) await m.Player!.create({ key, names: { en: `Synthetic ${i}` }, color: `#00000${i}`, pronoun: 'he' });
    const pack = await m.Pack!.create({ name: 'CAH - English - SyntheticR', game: 'cah', language: 'en', style: 'Synthetic', enabled: true });
    await m.Card!.create({ cardId: 'SY-RB01', pack: pack._id, game: 'cah', cardType: 'black', text: '{player} synthetic ___', tone: 'general' });
  });
  afterAll(async () => {
    rmSync(root, { recursive: true, force: true });
    if (conn) await dropAndClose(conn);
  });

  const db = () => conn.db!.databaseName;
  const count = () => conn.models.Restriction!.countDocuments();

  it('the backup covers the restrictions, players and cards collections', () => {
    expect(restrictionImportCollections(conn).sort()).toEqual(['cards', 'players', 'restrictions']);
  });

  it('preview (default) needs no backup, writes nothing and prints counts only', async () => {
    lines.length = 0;
    const r = await runRestrictionImport(conn, file, { apply: false }, log);
    expect(r.applied).toBeNull();
    expect(r.preview.ok).toBe(true);
    expect(await count()).toBe(0);
    const out = lines.join('\n');
    expect(out).toMatch(/PREVIEW \(read-only\): new 3/);
    expect(out).not.toMatch(/syn-|synthetic-topic|Synthetic|SY-RB01/); // no keys, topics, names or card IDs
  });

  it('apply is refused without --backup, with a missing, stale or tampered backup; succeeds with a current one', async () => {
    const { preview } = await runRestrictionImport(conn, file, { apply: false }, log);
    const base = { apply: true, confirm: db(), fingerprint: preview.fingerprint };
    await expect(runRestrictionImport(conn, file, base, log)).rejects.toThrow(/--backup/);
    await expect(runRestrictionImport(conn, file, { ...base, backup: '' }, log)).rejects.toThrow(/--backup/);
    await expect(runRestrictionImport(conn, file, { ...base, backup: join(root, 'missing') }, log)).rejects.toThrow(/no backup manifest/);
    await expect(runRestrictionImport(conn, file, { ...base, confirm: 'board_batikh', backup: join(root, 'missing') }, log)).rejects.toThrow(/--confirm/);

    // stale: a player changes after the backup
    const stale = await createBackup(conn, join(root, 'stale'));
    expect(stale.verified).toBe(true);
    await conn.models.Player!.updateOne({ key: 'syn-a' }, { $set: { color: '#123456' } });
    await expect(runRestrictionImport(conn, file, { ...base, backup: join(root, 'stale') }, log)).rejects.toThrow(/players is not current/);

    // tampered: a backup file no longer matches its manifest
    const tampered = await createBackup(conn, join(root, 'tampered'));
    const target = join(tampered.path, 'restrictions.ejson');
    writeFileSync(target, `${readFileSync(target, 'utf8').slice(0, -1)} ]`);
    await expect(runRestrictionImport(conn, file, { ...base, backup: join(root, 'tampered') }, log)).rejects.toThrow(/does not match its manifest/);
    expect(await count()).toBe(0); // nothing written by any refusal

    // current + verified → applied (counts only)
    await createBackup(conn, join(root, 'current'));
    lines.length = 0;
    const ok = await runRestrictionImport(conn, file, { ...base, backup: join(root, 'current') }, log);
    expect(ok.applied).toEqual({ created: 3, updated: 0, unchanged: 0 });
    expect(await count()).toBe(3);
    expect(lines.join('\n')).toMatch(/APPLIED: created 3 · updated 0 · unchanged 0/);
    expect(lines.join('\n')).not.toMatch(/syn-|synthetic-topic|Synthetic|SY-RB01/);

    // the same backup is no longer current once the import changed the restrictions
    const again = await runRestrictionImport(conn, file, { apply: false }, log);
    await expect(runRestrictionImport(conn, file, { ...base, fingerprint: again.preview.fingerprint, backup: join(root, 'current') }, log)).rejects.toThrow(/restrictions is not current/);
  });
});
