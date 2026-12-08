import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import mongoose, { type Connection } from 'mongoose';

/**
 * Verified local backups (read-only on the database): canonical Extended JSON per collection
 * (ObjectId, Date and Binary kept exactly) + index definitions + a manifest with counts and SHA-256.
 * Used before destructive admin operations, which refuse to run without a backup that is VERIFIED
 * and CURRENT (the backed-up collection equals the live collection right now).
 */
const { EJSON } = mongoose.mongo.BSON;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export interface BackupManifest {
  database: string;
  createdAt: string;
  collections: Record<string, { count: number; sha256: string; indexes: string[] }>;
}

async function liveText(conn: Connection, collection: string): Promise<string> {
  return EJSON.stringify(await conn.db!.collection(collection).find().sort({ _id: 1 }).toArray(), { relaxed: false });
}

/** Writes a backup into a NEW directory `<dir>/<database>` and verifies it. Never overwrites. */
export async function createBackup(conn: Connection, dir: string): Promise<{ path: string; manifest: BackupManifest; verified: boolean }> {
  const database = conn.db!.databaseName;
  const out = join(dir, database);
  if (existsSync(out)) throw new Error('Backup folder already exists — choose a new folder (nothing overwritten)');
  mkdirSync(out, { recursive: true });
  const manifest: BackupManifest = { database, createdAt: new Date().toISOString(), collections: {} };
  for (const name of (await conn.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort()) {
    const text = await liveText(conn, name);
    writeFileSync(join(out, `${name}.ejson`), text);
    const indexes = await conn.db!.collection(name).indexes();
    writeFileSync(join(out, `${name}.indexes.json`), JSON.stringify(indexes, null, 2));
    manifest.collections[name] = { count: (EJSON.parse(text) as unknown[]).length, sha256: sha(text), indexes: indexes.map((i) => String(i.name)) };
  }
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const verified = (await verifyBackupCurrent(conn, dir, Object.keys(manifest.collections))).ok;
  return { path: out, manifest, verified };
}

/**
 * The backup in `<dir>/<database>` is intact (files match the manifest) and CURRENT for these
 * collections (identical to the live data now). Missing collections count as empty on both sides.
 */
export async function verifyBackupCurrent(conn: Connection, dir: string, collections: readonly string[]): Promise<{ ok: true } | { ok: false; reason: string }> {
  const database = conn.db!.databaseName;
  const base = join(dir, database);
  const manifestPath = join(base, 'manifest.json');
  if (!existsSync(manifestPath)) return { ok: false, reason: 'no backup manifest for this database in that folder' };
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as BackupManifest;
  } catch {
    return { ok: false, reason: 'backup manifest unreadable' };
  }
  if (manifest.database !== database) return { ok: false, reason: 'backup is for another database' };
  for (const name of collections) {
    const entry = manifest.collections[name];
    const live = await liveText(conn, name);
    if (!entry) {
      if (live !== '[]') return { ok: false, reason: `backup lacks the ${name} collection` };
      continue;
    }
    const file = join(base, `${name}.ejson`);
    if (!existsSync(file)) return { ok: false, reason: `backup file missing for ${name}` };
    const text = readFileSync(file, 'utf8');
    if (sha(text) !== entry.sha256) return { ok: false, reason: `backup file for ${name} does not match its manifest` };
    if (sha(live) !== entry.sha256) return { ok: false, reason: `backup of ${name} is not current (data changed since the backup)` };
  }
  return { ok: true };
}
