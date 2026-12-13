import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import mongoose, { type Connection } from 'mongoose';
import { REAL_DB, SYNTHETIC_DB, TEST_DB_PATTERN } from '../config/database-target';
import type { BackupManifest } from './backup';

/**
 * Safe RESTORE of a backup written by createBackup() (backup.ts) into a NEW, EMPTY database.
 *
 *   inspectBackup(dir)  read-only: structure, SHA-256 of every data file, EJSON parse, counts, index names.
 *   restoreBackup(...)  refuses unless inspect passes, the target is an allowed name and the target is empty;
 *                       inserts the documents, recreates the indexes, then VERIFIES (collection set,
 *                       counts, canonical export SHA-256 = manifest, index definitions). Any failure after
 *                       the first write drops the target database again (it was new and empty).
 *
 * Allowed targets (this milestone): board_batikh_test_* (automated tests) and board_batikh_restore_*
 * (rehearsals). The real database and the synthetic dev database are ALWAYS refused.
 *
 * Unknown-files policy: the backup folder must contain exactly manifest.json + `<name>.ejson` +
 * `<name>.indexes.json` for every collection in the manifest — any other file, sub-folder or link
 * makes the backup ambiguous and is refused (nothing is ignored silently).
 *
 * Numeric types: the backup's canonical export reads through the Node driver, which promotes Int64 and
 * Double to JS numbers, so an integral double outside the 32-bit range is exported as $numberLong.
 * The Node driver (the only writer of this app's data) stores such JS numbers as double, so a
 * $numberLong within the safe-integer range is restored as Double; Int32, non-integral Double,
 * ObjectId, Date, Binary, Decimal128 etc. are restored exactly as written in the file.
 */
const { EJSON, Double } = mongoose.mongo.BSON;

/** Rehearsal databases created by the restore command, e.g. board_batikh_restore_rehearsal_20261213t1200. */
export const RESTORE_DB_PATTERN = /^board_batikh_restore_[a-z0-9_]{4,42}$/;
/** Safe collection names (no dots → no system.* collections, no path separators or traversal). */
const COLLECTION_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const INSERT_BATCH = 500;

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** MUST stay identical to liveText() in backup.ts — the manifest hashes are computed this way. */
async function canonicalExport(conn: Connection, collection: string): Promise<string> {
  return EJSON.stringify(await conn.db!.collection(collection).find().sort({ _id: 1 }).toArray(), { relaxed: false });
}

/** null = allowed; otherwise the reason the database may not be a restore target. */
export function restoreTargetRefusal(name: string): string | null {
  if (name === REAL_DB) return `restore into the REAL database "${REAL_DB}" is disabled in this version — restore into a board_batikh_restore_* database instead`;
  if (name === SYNTHETIC_DB) return `restore into the synthetic development database "${SYNTHETIC_DB}" is refused`;
  if (TEST_DB_PATTERN.test(name) || RESTORE_DB_PATTERN.test(name)) return null;
  return `"${name}" is not an allowed restore target (allowed: board_batikh_test_* or board_batikh_restore_<4–42 of a-z 0-9 _>)`;
}

export interface BackupSummary {
  sourceDatabase: string;
  createdAt: string;
  collections: { name: string; count: number; indexes: number; bytes: number }[];
  totalDocuments: number;
  totalBytes: number;
  photoCount: number;
}

export type InspectResult = { ok: true; summary: BackupSummary } | { ok: false; problems: string[] };

interface LoadedCollection {
  name: string;
  docs: Record<string, unknown>[];
  indexes: Record<string, unknown>[];
}

type LoadResult = { ok: true; summary: BackupSummary; manifest: BackupManifest; collections: LoadedCollection[] } | { ok: false; problems: string[] };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function loadBackup(dir: string): LoadResult {
  const problems: string[] = [];
  const base = resolve(dir);
  if (!existsSync(base) || !lstatSync(base).isDirectory()) return { ok: false, problems: ['backup folder not found (give the folder that contains manifest.json)'] };
  const manifestPath = join(base, 'manifest.json');
  if (!existsSync(manifestPath)) return { ok: false, problems: ['manifest.json missing (give the folder that contains manifest.json)'] };

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as BackupManifest;
  } catch {
    return { ok: false, problems: ['manifest.json is not valid JSON'] };
  }
  if (!isPlainObject(manifest) || typeof manifest.database !== 'string' || typeof manifest.createdAt !== 'string' || !isPlainObject(manifest.collections)) {
    return { ok: false, problems: ['manifest.json lacks database / createdAt / collections'] };
  }
  const names = Object.keys(manifest.collections).sort();
  const bad = names.filter((n) => !COLLECTION_NAME.test(n));
  if (bad.length) return { ok: false, problems: [`manifest lists unsafe collection names (${bad.length}) — refused`] };
  for (const n of names) {
    const e = manifest.collections[n] as unknown;
    if (
      !isPlainObject(e) ||
      !Number.isInteger(e.count) ||
      (e.count as number) < 0 ||
      typeof e.sha256 !== 'string' ||
      !SHA256_HEX.test(e.sha256) ||
      !Array.isArray(e.indexes) ||
      !e.indexes.every((i) => typeof i === 'string')
    ) {
      problems.push(`manifest entry for ${n} is malformed`);
    }
  }
  if (problems.length) return { ok: false, problems };

  // exact file set — anything else makes the backup ambiguous
  const expected = new Set(['manifest.json', ...names.flatMap((n) => [`${n}.ejson`, `${n}.indexes.json`])]);
  const present = readdirSync(base, { withFileTypes: true });
  for (const entry of present) {
    if (!expected.has(entry.name)) problems.push(`unexpected entry in backup folder: ${entry.name}`);
    else if (!entry.isFile()) problems.push(`${entry.name} is not a regular file`);
  }
  const presentNames = new Set(present.map((e) => e.name));
  for (const f of expected) if (!presentNames.has(f)) problems.push(`file missing: ${f}`);
  if (problems.length) return { ok: false, problems };

  const collections: LoadedCollection[] = [];
  const summaryRows: BackupSummary['collections'] = [];
  let totalBytes = 0;
  for (const name of names) {
    const entry = manifest.collections[name]!;
    const dataPath = join(base, `${name}.ejson`);
    const indexPath = join(base, `${name}.indexes.json`);
    if (!resolve(dataPath).startsWith(base + sep) || !resolve(indexPath).startsWith(base + sep)) {
      problems.push(`path for ${name} escapes the backup folder`);
      continue;
    }
    const bytes = readFileSync(dataPath);
    const indexBytes = readFileSync(indexPath);
    totalBytes += bytes.length + indexBytes.length;
    if (sha(bytes) !== entry.sha256) {
      problems.push(`${name}.ejson does not match its manifest SHA-256 (changed or damaged)`);
      continue;
    }
    let docs: unknown;
    try {
      docs = EJSON.parse(bytes.toString('utf8'), { relaxed: false });
    } catch {
      problems.push(`${name}.ejson is not valid Extended JSON (truncated or damaged)`);
      continue;
    }
    if (!Array.isArray(docs) || !docs.every((d) => isPlainObject(d) && '_id' in d)) {
      problems.push(`${name}.ejson is not a list of documents with _id`);
      continue;
    }
    if (docs.length !== entry.count) {
      problems.push(`${name}: ${docs.length} documents in the file but the manifest says ${entry.count}`);
      continue;
    }
    let indexes: unknown;
    try {
      indexes = JSON.parse(indexBytes.toString('utf8'));
    } catch {
      problems.push(`${name}.indexes.json is not valid JSON`);
      continue;
    }
    if (!Array.isArray(indexes) || !indexes.every((i) => isPlainObject(i) && typeof i.name === 'string' && isPlainObject(i.key))) {
      problems.push(`${name}.indexes.json is not a list of index definitions`);
      continue;
    }
    const indexNames = (indexes as { name: string }[]).map((i) => i.name).sort();
    const manifestIndexNames = [...entry.indexes].sort();
    if (JSON.stringify(indexNames) !== JSON.stringify(manifestIndexNames)) {
      problems.push(`${name}.indexes.json does not match the index names in the manifest`);
      continue;
    }
    if (!indexNames.includes('_id_')) {
      problems.push(`${name}.indexes.json lacks the _id_ index`);
      continue;
    }
    collections.push({ name, docs: docs as Record<string, unknown>[], indexes: indexes as Record<string, unknown>[] });
    summaryRows.push({ name, count: docs.length, indexes: indexNames.length, bytes: bytes.length + indexBytes.length });
  }
  if (problems.length) return { ok: false, problems };
  const summary: BackupSummary = {
    sourceDatabase: manifest.database,
    createdAt: manifest.createdAt,
    collections: summaryRows,
    totalDocuments: summaryRows.reduce((s, r) => s + r.count, 0),
    totalBytes,
    photoCount: summaryRows.find((r) => r.name === 'photos')?.count ?? 0,
  };
  return { ok: true, summary, manifest, collections };
}

/** Read-only check of a backup folder (the folder that contains manifest.json). Never connects to a database. */
export function inspectBackup(dir: string): InspectResult {
  const loaded = loadBackup(dir);
  return loaded.ok ? { ok: true, summary: loaded.summary } : loaded;
}

/** $numberLong within the safe-integer range → Double (see the header comment). */
function restoreNumbers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(restoreNumbers);
  if (typeof value !== 'object' || value === null) return value;
  const bsonType = (value as { _bsontype?: string })._bsontype;
  if (bsonType === 'Long') {
    const n = (value as mongoose.mongo.BSON.Long).toNumber();
    return Number.isSafeInteger(n) ? new Double(n) : value;
  }
  if (bsonType !== undefined || value instanceof Date) return value; // ObjectId, Binary, Decimal128, Int32, Double …
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = restoreNumbers(v);
  return out;
}

/** Index definition from indexes.json → createIndexes() spec (v/ns dropped; options kept exactly). */
function toIndexSpec(def: Record<string, unknown>): Record<string, unknown> {
  const { v: _v, ns: _ns, key, ...options } = def;
  const rawKey = key as Record<string, unknown>;
  let specKey: Record<string, unknown> = rawKey;
  if ('_fts' in rawKey) {
    // text index: the stored key is {_fts:'text', _ftsx:1}; rebuild the field list from weights
    specKey = {};
    for (const [k, v] of Object.entries(rawKey)) {
      if (k === '_fts') for (const field of Object.keys((options.weights as Record<string, unknown>) ?? {})) specKey[field] = 'text';
      else if (k !== '_ftsx') specKey[k] = v;
    }
  }
  return { key: specKey, ...options };
}

/** Comparable form of an index definition (top-level options sorted, `ns` ignored). */
function indexFingerprint(def: Record<string, unknown>): string {
  return JSON.stringify(
    Object.entries(def)
      .filter(([k]) => k !== 'ns')
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

export interface RestoreVerification {
  collections: { name: string; count: number; expectedCount: number; sha256Match: boolean; indexesMatch: boolean }[];
  collectionSetMatches: boolean;
  ok: boolean;
}

export type RestoreResult =
  | { ok: true; targetDbName: string; summary: BackupSummary; verification: RestoreVerification }
  | { ok: false; refused: true; reason: string; problems?: string[] }
  | { ok: false; refused: false; stage: 'apply' | 'verify'; reason: string; verification?: RestoreVerification; targetDropped: boolean };

export interface RestoreOptions {
  /** The folder that contains manifest.json. */
  dir: string;
  targetDbName: string;
  /** MongoDB server address; the target database is selected by name and verified after connecting. */
  uri: string;
  /** Test hook: runs after each collection is written (throwing simulates a failure mid-apply). */
  afterCollection?: (name: string) => void | Promise<void>;
}

async function verifyRestored(conn: Connection, manifest: BackupManifest, collections: LoadedCollection[]): Promise<RestoreVerification> {
  const live = (await conn.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
  const expected = Object.keys(manifest.collections).sort();
  const rows: RestoreVerification['collections'] = [];
  for (const c of collections) {
    const entry = manifest.collections[c.name]!;
    const text = await canonicalExport(conn, c.name);
    const count = (EJSON.parse(text) as unknown[]).length;
    const restoredIndexes = (await conn.db!.collection(c.name).indexes()) as unknown as Record<string, unknown>[];
    const a = restoredIndexes.map((i) => indexFingerprint(i)).sort();
    const b = c.indexes.map((i) => indexFingerprint(i)).sort();
    rows.push({ name: c.name, count, expectedCount: entry.count, sha256Match: sha(text) === entry.sha256, indexesMatch: JSON.stringify(a) === JSON.stringify(b) });
  }
  const collectionSetMatches = JSON.stringify(live) === JSON.stringify(expected);
  return { collections: rows, collectionSetMatches, ok: collectionSetMatches && rows.every((r) => r.count === r.expectedCount && r.sha256Match && r.indexesMatch) };
}

/** Drops the (new) target database after a failed restore; re-checks the live name first. */
async function dropFailedTarget(conn: Connection, targetDbName: string): Promise<boolean> {
  try {
    if (conn.db?.databaseName !== targetDbName || restoreTargetRefusal(targetDbName) !== null) return false;
    await conn.db.dropDatabase();
    return (await conn.db.listCollections({}, { nameOnly: true }).toArray()).length === 0;
  } catch {
    return false;
  }
}

export async function restoreBackup(options: RestoreOptions): Promise<RestoreResult> {
  const { dir, targetDbName, uri } = options;
  const refusal = restoreTargetRefusal(targetDbName);
  if (refusal) return { ok: false, refused: true, reason: refusal };
  const loaded = loadBackup(dir);
  if (!loaded.ok) return { ok: false, refused: true, reason: 'backup failed inspection', problems: loaded.problems };

  const conn = await mongoose.createConnection(uri, { dbName: targetDbName, serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false }).asPromise();
  try {
    if (conn.db?.databaseName !== targetDbName) return { ok: false, refused: true, reason: `connected to "${conn.db?.databaseName ?? '(none)'}" instead of "${targetDbName}"` };
    const existing = await conn.db.listCollections({}, { nameOnly: true }).toArray();
    if (existing.length > 0) return { ok: false, refused: true, reason: `target database "${targetDbName}" already exists with ${existing.length} collection(s) — restore only into a new, empty database (nothing changed)` };

    // ── apply (from here on, any failure drops the target) ──
    try {
      for (const c of loaded.collections) {
        await conn.db.createCollection(c.name);
        const coll = conn.db.collection(c.name);
        for (let i = 0; i < c.docs.length; i += INSERT_BATCH) {
          const batch = c.docs.slice(i, i + INSERT_BATCH).map((d) => restoreNumbers(d) as Record<string, unknown>);
          await coll.insertMany(batch, { ordered: true, bypassDocumentValidation: true });
        }
        const specs = c.indexes.filter((i) => i.name !== '_id_').map(toIndexSpec);
        if (specs.length) await coll.createIndexes(specs as never);
        await options.afterCollection?.(c.name);
      }
    } catch (error) {
      const targetDropped = await dropFailedTarget(conn, targetDbName);
      return { ok: false, refused: false, stage: 'apply', reason: error instanceof Error ? error.message : String(error), targetDropped };
    }

    // ── verify ──
    let verification: RestoreVerification;
    try {
      verification = await verifyRestored(conn, loaded.manifest, loaded.collections);
    } catch (error) {
      const targetDropped = await dropFailedTarget(conn, targetDbName);
      return { ok: false, refused: false, stage: 'verify', reason: error instanceof Error ? error.message : String(error), targetDropped };
    }
    if (!verification.ok) {
      const targetDropped = await dropFailedTarget(conn, targetDbName);
      return { ok: false, refused: false, stage: 'verify', reason: 'restored data does not match the backup', verification, targetDropped };
    }
    return { ok: true, targetDbName, summary: loaded.summary, verification };
  } finally {
    await conn.close();
  }
}
