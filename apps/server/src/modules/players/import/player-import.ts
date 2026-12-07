import mongoose, { type Connection, type Types } from 'mongoose';
import { PRONOUNS } from '@board-batikh/shared';
import { createMissingIndexes, formatIndexReport } from '../../../database/index-verification';
import { registerModels } from '../../../database/models';
import { acceptValidWebp, PhotoProcessingError, type ProcessedPhoto } from '../../photos/image-processing';
import { PLAYER_KEY, PlayerSchema } from '../schemas/player.schema';

/**
 * Safe, repeatable Player + avatar Photo import (owner-approved 2026-12-07).
 *
 * plan  → READ-ONLY: validates every row with the real schema rules, accepts avatars as-is only if
 *         they pass full Photo validation, matches players by `key` and avatars by sha256+kind,
 *         checks photo existence/kind of existing references and the single-admin rule, and
 *         lists exactly what would change (field by field).
 * apply → writes only a READY plan, after an explicit database-name confirmation. Creates missing
 *         indexes first (key uniqueness), then per player: avatar (reuse or create) → player
 *         (create, or update only with allowUpdates). Stops at the first failure and removes a
 *         photo it just created if nothing references it. Re-running converges (idempotent).
 */

export interface PlayerImportRow {
  key: string;
  names: { en: string; ar?: string | null; hy?: string | null };
  pronoun: 'he' | 'she' | null;
  color: string;
  colorName?: string;
  active?: boolean;
  isAdmin?: boolean;
  /** Avatar file (an already-valid 512×512 WebP), relative to the repo root. Optional. */
  avatar?: string | null;
}

export interface PlayerImportFile {
  players: PlayerImportRow[];
}

export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface PlannedPlayer {
  key: string;
  names: { en: string; ar: string | null; hy: string | null };
  pronoun: string | null;
  color: string;
  colorName?: string;
  active: boolean;
  isAdmin: boolean;
  avatar: { path: string; width: number; height: number; size: number; sha256: string; hasAlpha: boolean } | null;
  /** Existing player matched by key. */
  existingId: string | null;
  action: 'create' | 'update' | 'unchanged' | 'blocked';
  changes: FieldChange[];
  photoAction: 'create' | 'reuse' | 'keep' | 'none';
  reusePhotoId: string | null;
  issues: string[];
  needsOwnerInput: string[];
}

export interface PlayerImportPlan {
  database: string;
  rows: PlannedPlayer[];
  errors: string[];
  warnings: string[];
  ready: boolean;
  summary: { create: number; update: number; unchanged: number; blocked: number; photosNew: number; photosReused: number };
  /** Validated avatar bytes per key (never printed). */
  avatars: Map<string, ProcessedPhoto>;
}

interface PlayerRecord {
  _id: Types.ObjectId;
  key?: string;
  names?: { en?: string; ar?: string | null; hy?: string | null };
  pronoun?: string;
  color?: string;
  active?: boolean;
  isAdmin?: boolean;
  photo?: Types.ObjectId | null;
}

const COMPARED: (keyof Omit<PlannedPlayer, 'avatar'>)[] = ['pronoun', 'color', 'active', 'isAdmin'];

/** READ-ONLY. Never writes and never creates the database. */
export async function planPlayerImport(
  conn: Connection,
  file: PlayerImportFile,
  loadAvatar: (path: string) => Promise<Buffer>,
): Promise<PlayerImportPlan> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const avatars = new Map<string, ProcessedPhoto>();
  const empty = { create: 0, update: 0, unchanged: 0, blocked: 0, photosNew: 0, photosReused: 0 };
  const database = conn.db!.databaseName;
  if (!file || !Array.isArray(file.players) || file.players.length === 0) {
    return { database, rows: [], errors: ['The import file has no "players" list'], warnings, ready: false, summary: empty, avatars };
  }

  const players = conn.db!.collection<PlayerRecord>('players');
  const photos = conn.db!.collection('photos');
  const Check = mongoose.createConnection().model('PlayerImportCheck', PlayerSchema); // in-memory rules only
  const keyCount = new Map<string, number>();
  for (const p of file.players) keyCount.set(p?.key, (keyCount.get(p?.key) ?? 0) + 1);
  const shaOwner = new Map<string, string>();
  const rows: PlannedPlayer[] = [];

  for (const p of file.players) {
    const issues: string[] = [];
    const needsOwnerInput: string[] = [];
    if (typeof p.key !== 'string' || !PLAYER_KEY.test(p.key)) issues.push(`key "${p?.key}" must be lowercase letters/digits/dashes`);
    else if ((keyCount.get(p.key) ?? 0) > 1) issues.push(`key "${p.key}" is used more than once`);
    if (p.pronoun === null || p.pronoun === undefined) needsOwnerInput.push('he/she');
    else if (!(PRONOUNS as readonly string[]).includes(p.pronoun)) issues.push(`he/she must be "he" or "she" (got "${p.pronoun}")`);
    if (p.isAdmin !== undefined && typeof p.isAdmin !== 'boolean') issues.push('isAdmin must be true or false');
    if (p.active !== undefined && typeof p.active !== 'boolean') issues.push('active must be true or false');

    const doc = new Check({ key: p.key, names: p.names, color: p.color, pronoun: p.pronoun ?? 'he', active: p.active ?? true, isAdmin: p.isAdmin ?? false });
    try {
      await doc.validate();
    } catch (error) {
      for (const [path, err] of Object.entries((error as mongoose.Error.ValidationError).errors ?? {})) issues.push(`${path}: ${err.message}`);
    }
    const names = { en: doc.names?.en ?? '', ar: doc.names?.ar ?? null, hy: doc.names?.hy ?? null };

    // Avatar: stored as-is, only if it passes the full Photo validation (never converted here).
    let avatar: PlannedPlayer['avatar'] = null;
    if (p.avatar) {
      try {
        const accepted = await acceptValidWebp(await loadAvatar(p.avatar), 'avatar');
        avatar = { path: p.avatar, width: accepted.width, height: accepted.height, size: accepted.size, sha256: accepted.sha256, hasAlpha: accepted.hasAlpha };
        const other = shaOwner.get(accepted.sha256);
        if (other) issues.push(`avatar is the same image as "${other}"`);
        else {
          shaOwner.set(accepted.sha256, p.key);
          avatars.set(p.key, accepted);
        }
      } catch (error) {
        issues.push(error instanceof PhotoProcessingError ? `avatar rejected (${error.code}): ${error.message}` : `avatar could not be read: ${(error as Error).message}`);
      }
    }

    // Match an existing player by key (MongoDB _id stays the identity).
    const existing = typeof p.key === 'string' ? await players.findOne({ key: p.key }) : null;
    const changes: FieldChange[] = [];
    let existingPhotoSha: string | null = null;
    if (existing) {
      if (existing.photo) {
        const ref = await photos.findOne({ _id: existing.photo }, { projection: { kind: 1, sha256: 1 } });
        if (!ref) issues.push(`existing player's photo ${existing.photo} does not exist (dangling reference)`);
        else if (ref.kind !== 'avatar') issues.push(`existing player's photo ${existing.photo} is a ${ref.kind}, not an avatar`);
        else existingPhotoSha = ref.sha256 as string;
      }
      for (const lang of ['en', 'ar', 'hy'] as const) {
        const from = existing.names?.[lang] ?? null;
        if (from !== names[lang]) changes.push({ field: `names.${lang}`, from, to: names[lang] });
      }
      const desired = { pronoun: p.pronoun, color: doc.color, active: doc.active, isAdmin: doc.isAdmin } as Record<string, unknown>;
      for (const field of COMPARED) {
        const from = (existing as unknown as Record<string, unknown>)[field] ?? null;
        if (from !== desired[field]) changes.push({ field, from, to: desired[field] });
      }
      if (avatar && avatar.sha256 !== existingPhotoSha) changes.push({ field: 'avatar', from: existingPhotoSha ? `sha ${existingPhotoSha.slice(0, 10)}…` : null, to: `sha ${avatar.sha256.slice(0, 10)}…` });
    }

    // Avatar photo: reuse an identical stored avatar (sha256 + kind) instead of duplicating it.
    let photoAction: PlannedPlayer['photoAction'] = 'none';
    let reusePhotoId: string | null = null;
    if (avatar) {
      if (existing && existingPhotoSha === avatar.sha256) photoAction = 'keep';
      else {
        const same = await photos.findOne({ sha256: avatar.sha256, kind: 'avatar' }, { projection: { _id: 1 } });
        if (same) {
          photoAction = 'reuse';
          reusePhotoId = String(same._id);
        } else photoAction = 'create';
      }
    }

    const blocked = issues.length > 0 || needsOwnerInput.length > 0;
    rows.push({
      key: p.key,
      names,
      pronoun: p.pronoun ?? null,
      color: doc.color,
      colorName: p.colorName,
      active: doc.active,
      isAdmin: doc.isAdmin,
      avatar,
      existingId: existing ? String(existing._id) : null,
      action: blocked ? 'blocked' : !existing ? 'create' : changes.length ? 'update' : 'unchanged',
      changes,
      photoAction: blocked ? 'none' : photoAction,
      reusePhotoId,
      issues,
      needsOwnerInput,
    });
    if (!avatar) warnings.push(`${p.key}: no avatar (allowed — a temporary coloured avatar is used until the admin assigns one)`);
  }

  // Single designated admin across the file and every other player already in the database.
  const fileKeys = new Set(rows.map((r) => r.key));
  const otherAdmins = await players
    .find({ isAdmin: true, $or: [{ key: { $exists: false } }, { key: { $nin: [...fileKeys] } }] }, { projection: { names: 1, key: 1 } })
    .toArray();
  const fileAdmins = rows.filter((r) => r.isAdmin).map((r) => r.key);
  if (fileAdmins.length + otherAdmins.length !== 1) {
    errors.push(
      `Exactly one admin player is required: file ${fileAdmins.join(', ') || 'none'}; database (not in file) ${otherAdmins.map((a) => a.key ?? a.names?.en).join(', ') || 'none'}`,
    );
  }

  // Keyless players with the same English name: names are not unique, so the import creates a separate player.
  const keyless = await players.find({ key: { $exists: false }, 'names.en': { $in: rows.map((r) => r.names.en) } }, { projection: { names: 1 } }).toArray();
  for (const k of keyless) warnings.push(`a player without a key is already named "${k.names?.en}" (${k._id}) — the import creates a separate player; assign the key in /admin first if it is the same person`);

  const byColor = new Map<string, string[]>();
  for (const r of rows) byColor.set(r.color, [...(byColor.get(r.color) ?? []), r.key]);
  for (const [color, keys] of byColor) if (keys.length > 1) warnings.push(`colour ${color} is used by ${keys.join(', ')}`);

  const count = (a: PlannedPlayer['action']) => rows.filter((r) => r.action === a).length;
  const summary = {
    create: count('create'),
    update: count('update'),
    unchanged: count('unchanged'),
    blocked: count('blocked'),
    photosNew: rows.filter((r) => r.photoAction === 'create').length,
    photosReused: rows.filter((r) => r.photoAction === 'reuse').length,
  };
  return { database, rows, errors, warnings, ready: errors.length === 0 && summary.blocked === 0, summary, avatars };
}

export interface ApplyResult {
  created: string[];
  updated: string[];
  unchanged: string[];
  skippedUpdates: string[];
  photosCreated: number;
  photosReused: number;
  orphansRemoved: number;
  failed: { key: string; error: string } | null;
  verified: string[];
}

async function isPhotoReferenced(conn: Connection, id: Types.ObjectId): Promise<boolean> {
  const db = conn.db!;
  return (
    (await db.collection('players').countDocuments({ photo: id }, { limit: 1 })) > 0 ||
    (await db.collection('games').countDocuments({ sticker: id }, { limit: 1 })) > 0 ||
    (await db.collection('cards').countDocuments({ photo: id }, { limit: 1 })) > 0
  );
}

/** Writes a READY plan. `confirmDatabase` must equal the connected database name. */
export async function applyPlayerImport(
  conn: Connection,
  plan: PlayerImportPlan,
  options: { confirmDatabase: string; allowUpdates?: boolean },
): Promise<ApplyResult> {
  if (!plan.ready) throw new Error('Refusing to apply: the plan is not ready (see preview errors/blocked rows)');
  if (options.confirmDatabase !== conn.db!.databaseName || plan.database !== conn.db!.databaseName) {
    throw new Error(`Refusing to apply: confirmation "${options.confirmDatabase}" does not match the connected database "${conn.db!.databaseName}"`);
  }
  registerModels(conn);
  const Player = conn.models.Player!;
  const Photo = conn.models.Photo!;

  // 0. Required indexes first (create-only), so key uniqueness is enforced before any insert.
  const indexes = await createMissingIndexes(conn);
  if (!indexes.report.ok || indexes.failed.length) throw new Error(`Refusing to apply: indexes not ready\n${formatIndexReport(indexes.report)}`);

  const result: ApplyResult = { created: [], updated: [], unchanged: [], skippedUpdates: [], photosCreated: 0, photosReused: 0, orphansRemoved: 0, failed: null, verified: [] };
  for (const row of plan.rows) {
    if (row.action === 'unchanged') {
      result.unchanged.push(row.key);
      continue;
    }
    if (row.action === 'update' && !options.allowUpdates) {
      result.skippedUpdates.push(row.key);
      continue;
    }
    let createdPhotoId: Types.ObjectId | null = null;
    try {
      // 1. Avatar photo: keep / reuse / create (Photo schema validates the bytes again).
      let photoId: Types.ObjectId | null | undefined;
      if (row.photoAction === 'reuse') {
        photoId = new mongoose.Types.ObjectId(row.reusePhotoId!);
        result.photosReused += 1;
      } else if (row.photoAction === 'create') {
        const created = await Photo.create(plan.avatars.get(row.key)!);
        createdPhotoId = created._id as Types.ObjectId;
        photoId = createdPhotoId;
        result.photosCreated += 1;
      }
      const fields = { key: row.key, names: row.names, pronoun: row.pronoun, color: row.color, active: row.active, isAdmin: row.isAdmin };

      // 2. Player: create, or update (preserving _id and relationships).
      if (row.action === 'create') {
        await Player.create({ ...fields, photo: photoId ?? null });
        result.created.push(row.key);
      } else {
        const before = await Player.findById(row.existingId).lean<PlayerRecord>();
        const set: Record<string, unknown> = { ...fields };
        if (photoId) set.photo = photoId;
        await Player.updateOne({ _id: row.existingId }, { $set: set }, { runValidators: true });
        result.updated.push(row.key);
        // A replaced avatar is removed only if nothing references it any more.
        if (photoId && before?.photo && String(before.photo) !== String(photoId) && !(await isPhotoReferenced(conn, before.photo))) {
          await Photo.deleteOne({ _id: before.photo });
          result.orphansRemoved += 1;
        }
      }
    } catch (error) {
      // Compensate: never leave a photo we just created without a reference.
      if (createdPhotoId && !(await isPhotoReferenced(conn, createdPhotoId))) {
        await Photo.deleteOne({ _id: createdPhotoId });
        result.photosCreated -= 1;
        result.orphansRemoved += 1;
      }
      result.failed = { key: row.key, error: error instanceof Error ? error.message : String(error) };
      break; // stop at the first failure; re-running finishes the job
    }
  }

  // 3. Verify: every imported player exists, its photo exists and is an avatar; exactly one admin.
  for (const row of plan.rows) {
    const p = await Player.findOne({ key: row.key }).lean<PlayerRecord>();
    if (!p) continue;
    if (p.photo) {
      const ph = await Photo.findById(p.photo).lean<{ kind: string }>();
      if (!ph || ph.kind !== 'avatar') throw new Error(`Verification failed: ${row.key} has an invalid photo reference`);
    }
    result.verified.push(row.key);
  }
  if (!result.failed) {
    const admins = await Player.countDocuments({ isAdmin: true });
    if (admins !== 1) throw new Error(`Verification failed: ${admins} admin players after import`);
  }
  return result;
}
