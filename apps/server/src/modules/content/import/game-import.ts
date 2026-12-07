import mongoose, { type Connection, type Types } from 'mongoose';
import { GAME_DISPLAY_NAMES, GAME_KEYS, isGameKey } from '@board-batikh/shared';
import { createMissingIndexes, formatIndexReport } from '../../../database/index-verification';
import { registerModels } from '../../../database/models';
import { PhotoProcessingError, processImage, type ProcessedPhoto } from '../../photos/image-processing';
import { isPhotoReferenced } from '../../photos/photo-references';
import { GLOBAL_SETTINGS_KEY } from '../../settings/schemas/settings.schema';
import { GameSchema } from '../schemas/game.schema';

/**
 * Safe, repeatable Game + sticker import (same approach as the Player import).
 *
 * plan  → READ-ONLY: the complete set of 8 games, matched by `key` (unique) so the game _id — and
 *         therefore every past win in Night.gamesPlayed — is preserved. Stickers go through the
 *         approved processor (512×512 transparent canvas, contain, static WebP) and are reused by
 *         sha256 + kind "sticker". Existing sticker references must exist and be stickers.
 * apply → only a READY plan with a matching database confirmation; indexes first; create, or update
 *         only with allowUpdates (preserving _id). A sticker change sets stickerChangedAt — past
 *         wins show the new sticker because they reference the game, not the image. A replaced
 *         sticker is removed only if nothing references it. Stops at the first failure and removes
 *         a sticker it just created if unreferenced; re-running converges.
 *
 * Optional `champion` entry (Option A, approved 2026-12-07): the Night champion sticker is stored in
 * the single global Settings record (key "global"), NOT as a ninth Game. Same sticker processing,
 * reuse, update and orphan rules. The champion itself stays derived from tonight's wins.
 */

export interface GameImportRow {
  key: string;
  displayName: string;
  /** Sticker image (JPEG/PNG/WebP with transparency), relative to the repo root. */
  sticker?: string | null;
}

export interface GameImportFile {
  games: GameImportRow[];
  /** Night champion sticker → global Settings.championSticker. Omit to leave settings untouched. */
  champion?: { sticker: string } | null;
}

export type StickerInfo = { path: string; inputWidth: number; inputHeight: number; inputSize: number; width: number; height: number; size: number; sha256: string; hasAlpha: boolean };

export interface PlannedChampion {
  sticker: StickerInfo | null;
  existingId: string | null;
  action: 'create' | 'update' | 'unchanged' | 'blocked';
  changes: GameFieldChange[];
  photoAction: 'create' | 'reuse' | 'keep' | 'none';
  reusePhotoId: string | null;
  issues: string[];
}

export interface GameFieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface PlannedGame {
  key: string;
  displayName: string;
  sticker: StickerInfo | null;
  existingId: string | null;
  action: 'create' | 'update' | 'unchanged' | 'blocked';
  changes: GameFieldChange[];
  photoAction: 'create' | 'reuse' | 'keep' | 'none';
  reusePhotoId: string | null;
  issues: string[];
}

export interface GameImportPlan {
  database: string;
  rows: PlannedGame[];
  errors: string[];
  warnings: string[];
  ready: boolean;
  summary: {
    create: number;
    update: number;
    unchanged: number;
    blocked: number;
    /** Sticker photos incl. the champion's. */
    stickersNew: number;
    stickersReused: number;
    /** Global settings record: 'none' when the file has no champion entry. */
    settings: PlannedChampion['action'] | 'none';
  };
  /** Processed sticker bytes per game key (never printed). */
  stickers: Map<string, ProcessedPhoto>;
  champion: PlannedChampion | null;
  championSticker: ProcessedPhoto | null;
}

interface SettingsRecord {
  _id: Types.ObjectId;
  key: string;
  championSticker?: Types.ObjectId | null;
}

async function readSticker(
  path: string,
  loadImage: (path: string) => Promise<Buffer>,
  imageSize: (data: Buffer) => Promise<{ width: number; height: number }>,
): Promise<{ info: StickerInfo; processed: ProcessedPhoto } | { issue: string }> {
  try {
    const input = await loadImage(path);
    const size = await imageSize(input);
    const processed = await processImage(input, 'sticker');
    const info = { path, inputWidth: size.width, inputHeight: size.height, inputSize: input.length, width: processed.width, height: processed.height, size: processed.size, sha256: processed.sha256, hasAlpha: processed.hasAlpha };
    return { info, processed };
  } catch (error) {
    return { issue: error instanceof PhotoProcessingError ? `sticker rejected (${error.code}): ${error.message}` : `sticker could not be read: ${(error as Error).message}` };
  }
}

interface GameRecord {
  _id: Types.ObjectId;
  key: string;
  displayName?: string;
  sticker?: Types.ObjectId | null;
}

/** READ-ONLY. Never writes and never creates the database. */
export async function planGameImport(
  conn: Connection,
  file: GameImportFile,
  loadImage: (path: string) => Promise<Buffer>,
  imageSize: (data: Buffer) => Promise<{ width: number; height: number }>,
): Promise<GameImportPlan> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const stickers = new Map<string, ProcessedPhoto>();
  const summaryEmpty = { create: 0, update: 0, unchanged: 0, blocked: 0, stickersNew: 0, stickersReused: 0, settings: 'none' as const };
  const database = conn.db!.databaseName;
  if (!file || !Array.isArray(file.games) || file.games.length === 0) {
    return { database, rows: [], errors: ['The import file has no "games" list'], warnings, ready: false, summary: summaryEmpty, stickers, champion: null, championSticker: null };
  }

  // Complete set: every game exactly once (rules live in code; the database holds one row per game).
  const keys = file.games.map((g) => g?.key);
  const missing = GAME_KEYS.filter((k) => !keys.includes(k));
  if (missing.length) errors.push(`Missing games: ${missing.join(', ')} (all ${GAME_KEYS.length} are required)`);

  const games = conn.db!.collection<GameRecord>('games');
  const photos = conn.db!.collection('photos');
  const Check = mongoose.createConnection().model('GameImportCheck', GameSchema); // in-memory rules only
  const shaOwner = new Map<string, string>();
  const rows: PlannedGame[] = [];

  for (const g of file.games) {
    const issues: string[] = [];
    if (!isGameKey(g?.key)) issues.push(`unknown game key "${g?.key}" (allowed: ${GAME_KEYS.join(', ')})`);
    else if (keys.filter((k) => k === g.key).length > 1) issues.push(`game "${g.key}" is listed more than once`);
    const doc = new Check({ key: g?.key, displayName: g?.displayName });
    try {
      await doc.validate();
    } catch (error) {
      for (const [path, err] of Object.entries((error as mongoose.Error.ValidationError).errors ?? {})) {
        if (path !== 'key') issues.push(`${path}: ${err.message}`);
      }
    }
    const displayName = doc.displayName ?? '';
    if (isGameKey(g?.key) && displayName && displayName !== GAME_DISPLAY_NAMES[g.key]) {
      warnings.push(`${g.key}: display name "${displayName}" differs from the app's approved name "${GAME_DISPLAY_NAMES[g.key]}"`);
    }

    let sticker: PlannedGame['sticker'] = null;
    if (g?.sticker) {
      const read = await readSticker(g.sticker, loadImage, imageSize);
      if ('issue' in read) issues.push(read.issue);
      else {
        sticker = read.info;
        const other = shaOwner.get(read.info.sha256);
        if (other) issues.push(`sticker is the same image as "${other}"`);
        else {
          shaOwner.set(read.info.sha256, g.key);
          stickers.set(g.key, read.processed);
        }
      }
    } else {
      warnings.push(`${g?.key}: no sticker (allowed — can be added later in /admin)`);
    }

    const existing = isGameKey(g?.key) ? await games.findOne({ key: g.key }) : null;
    const changes: GameFieldChange[] = [];
    let existingStickerSha: string | null = null;
    if (existing) {
      if (existing.sticker) {
        const ref = await photos.findOne({ _id: existing.sticker }, { projection: { kind: 1, sha256: 1 } });
        if (!ref) issues.push(`existing game's sticker ${existing.sticker} does not exist (dangling reference)`);
        else if (ref.kind !== 'sticker') issues.push(`existing game's sticker ${existing.sticker} is a ${ref.kind}, not a sticker`);
        else existingStickerSha = ref.sha256 as string;
      }
      if ((existing.displayName ?? null) !== displayName) changes.push({ field: 'displayName', from: existing.displayName ?? null, to: displayName });
      if (sticker && sticker.sha256 !== existingStickerSha) {
        changes.push({ field: 'sticker', from: existingStickerSha ? `sha ${existingStickerSha.slice(0, 10)}…` : null, to: `sha ${sticker.sha256.slice(0, 10)}…` });
      }
    }

    let photoAction: PlannedGame['photoAction'] = 'none';
    let reusePhotoId: string | null = null;
    if (sticker) {
      if (existing && existingStickerSha === sticker.sha256) photoAction = 'keep';
      else {
        const same = await photos.findOne({ sha256: sticker.sha256, kind: 'sticker' }, { projection: { _id: 1 } });
        if (same) {
          photoAction = 'reuse';
          reusePhotoId = String(same._id);
        } else photoAction = 'create';
      }
    }

    const blocked = issues.length > 0;
    rows.push({
      key: g?.key,
      displayName,
      sticker,
      existingId: existing ? String(existing._id) : null,
      action: blocked ? 'blocked' : !existing ? 'create' : changes.length ? 'update' : 'unchanged',
      changes,
      photoAction: blocked ? 'none' : photoAction,
      reusePhotoId,
      issues,
    });
  }

  const extra = await games.find({ key: { $nin: keys.filter(isGameKey) } }, { projection: { key: 1 } }).toArray();
  if (extra.length) warnings.push(`the database has game rows not in the file (left unchanged): ${extra.map((e) => e.key).join(', ')}`);

  // Night champion sticker → the single global Settings record (never a Game row).
  let champion: PlannedChampion | null = null;
  let championSticker: ProcessedPhoto | null = null;
  if (file.champion !== undefined && file.champion !== null) {
    const issues: string[] = [];
    let sticker: StickerInfo | null = null;
    if (!file.champion.sticker) issues.push('the champion entry needs a sticker image');
    else {
      const read = await readSticker(file.champion.sticker, loadImage, imageSize);
      if ('issue' in read) issues.push(read.issue);
      else {
        sticker = read.info;
        const other = shaOwner.get(read.info.sha256);
        if (other) issues.push(`champion sticker is the same image as game "${other}"`);
        else championSticker = read.processed;
      }
    }
    const all = await conn.db!.collection<SettingsRecord>('settings').find({}).toArray();
    const existing = all.find((s) => s.key === GLOBAL_SETTINGS_KEY) ?? null;
    if (all.some((s) => s.key !== GLOBAL_SETTINGS_KEY)) issues.push('the settings collection has a record whose key is not "global"');
    const changes: GameFieldChange[] = [];
    let existingSha: string | null = null;
    if (existing?.championSticker) {
      const ref = await photos.findOne({ _id: existing.championSticker }, { projection: { kind: 1, sha256: 1 } });
      if (!ref) issues.push(`existing champion sticker ${existing.championSticker} does not exist (dangling reference)`);
      else if (ref.kind !== 'sticker') issues.push(`existing champion sticker ${existing.championSticker} is a ${ref.kind}, not a sticker`);
      else existingSha = ref.sha256 as string;
    }
    if (existing && sticker && sticker.sha256 !== existingSha) {
      changes.push({ field: 'championSticker', from: existingSha ? `sha ${existingSha.slice(0, 10)}…` : null, to: `sha ${sticker.sha256.slice(0, 10)}…` });
    }
    let photoAction: PlannedChampion['photoAction'] = 'none';
    let reusePhotoId: string | null = null;
    if (sticker) {
      if (existingSha === sticker.sha256) photoAction = 'keep';
      else {
        const same = await photos.findOne({ sha256: sticker.sha256, kind: 'sticker' }, { projection: { _id: 1 } });
        if (same) {
          photoAction = 'reuse';
          reusePhotoId = String(same._id);
        } else photoAction = 'create';
      }
    }
    const blocked = issues.length > 0;
    champion = {
      sticker,
      existingId: existing ? String(existing._id) : null,
      action: blocked ? 'blocked' : !existing ? 'create' : changes.length ? 'update' : 'unchanged',
      changes,
      photoAction: blocked ? 'none' : photoAction,
      reusePhotoId,
      issues,
    };
  } else {
    warnings.push('no champion entry — the global settings record is left unchanged');
  }

  const count = (a: PlannedGame['action']) => rows.filter((r) => r.action === a).length;
  const champ = (a: PlannedChampion['photoAction']) => (champion?.photoAction === a ? 1 : 0);
  const summary = {
    create: count('create'),
    update: count('update'),
    unchanged: count('unchanged'),
    blocked: count('blocked'),
    stickersNew: rows.filter((r) => r.photoAction === 'create').length + champ('create'),
    stickersReused: rows.filter((r) => r.photoAction === 'reuse').length + champ('reuse'),
    settings: champion?.action ?? ('none' as const),
  };
  const ready = errors.length === 0 && summary.blocked === 0 && champion?.action !== 'blocked';
  return { database, rows, errors, warnings, ready, summary, stickers, champion, championSticker };
}

export interface GameApplyResult {
  created: string[];
  updated: string[];
  unchanged: string[];
  skippedUpdates: string[];
  stickersCreated: number;
  stickersReused: number;
  orphansRemoved: number;
  /** Global settings record (champion sticker). */
  settings: 'created' | 'updated' | 'unchanged' | 'skipped' | 'none';
  failed: { key: string; error: string } | null;
  verified: string[];
}

/** Writes a READY plan. `confirmDatabase` must equal the connected database name. */
export async function applyGameImport(
  conn: Connection,
  plan: GameImportPlan,
  options: { confirmDatabase: string; allowUpdates?: boolean; now?: () => Date },
): Promise<GameApplyResult> {
  if (!plan.ready) throw new Error('Refusing to apply: the plan is not ready (see preview errors/blocked rows)');
  if (options.confirmDatabase !== conn.db!.databaseName || plan.database !== conn.db!.databaseName) {
    throw new Error(`Refusing to apply: confirmation "${options.confirmDatabase}" does not match the connected database "${conn.db!.databaseName}"`);
  }
  const now = options.now ?? (() => new Date());
  registerModels(conn);
  const Game = conn.models.Game!;
  const Photo = conn.models.Photo!;
  const Settings = conn.models.Settings!;

  const indexes = await createMissingIndexes(conn);
  if (!indexes.report.ok || indexes.failed.length) throw new Error(`Refusing to apply: indexes not ready\n${formatIndexReport(indexes.report)}`);

  const result: GameApplyResult = { created: [], updated: [], unchanged: [], skippedUpdates: [], stickersCreated: 0, stickersReused: 0, orphansRemoved: 0, settings: 'none', failed: null, verified: [] };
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
      let stickerId: Types.ObjectId | null | undefined;
      if (row.photoAction === 'reuse') {
        stickerId = new mongoose.Types.ObjectId(row.reusePhotoId!);
        result.stickersReused += 1;
      } else if (row.photoAction === 'create') {
        const created = await Photo.create(plan.stickers.get(row.key)!);
        createdPhotoId = created._id as Types.ObjectId;
        stickerId = createdPhotoId;
        result.stickersCreated += 1;
      }

      if (row.action === 'create') {
        await Game.create({ key: row.key, displayName: row.displayName, sticker: stickerId ?? null, stickerChangedAt: stickerId ? now() : null });
        result.created.push(row.key);
      } else {
        const before = await Game.findById(row.existingId).lean<GameRecord>();
        const set: Record<string, unknown> = { displayName: row.displayName };
        const stickerChanged = !!stickerId && String(before?.sticker ?? '') !== String(stickerId);
        if (stickerChanged) {
          set.sticker = stickerId;
          set.stickerChangedAt = now(); // past wins reference the game → they show the new sticker
        }
        await Game.updateOne({ _id: row.existingId }, { $set: set }, { runValidators: true });
        result.updated.push(row.key);
        if (stickerChanged && before?.sticker && !(await isPhotoReferenced(conn, before.sticker))) {
          await Photo.deleteOne({ _id: before.sticker });
          result.orphansRemoved += 1;
        }
      }
    } catch (error) {
      if (createdPhotoId && !(await isPhotoReferenced(conn, createdPhotoId))) {
        await Photo.deleteOne({ _id: createdPhotoId });
        result.stickersCreated -= 1;
        result.orphansRemoved += 1;
      }
      result.failed = { key: row.key, error: error instanceof Error ? error.message : String(error) };
      break;
    }
  }

  const ch = plan.champion;
  if (ch && !result.failed) {
    if (ch.action === 'unchanged') result.settings = 'unchanged';
    else if (ch.action === 'update' && !options.allowUpdates) {
      result.settings = 'skipped';
      result.skippedUpdates.push('champion');
    } else {
      let createdPhotoId: Types.ObjectId | null = null;
      try {
        let stickerId: Types.ObjectId | null = null;
        if (ch.photoAction === 'reuse') {
          stickerId = new mongoose.Types.ObjectId(ch.reusePhotoId!);
          result.stickersReused += 1;
        } else if (ch.photoAction === 'create') {
          const created = await Photo.create(plan.championSticker!);
          createdPhotoId = created._id as Types.ObjectId;
          stickerId = createdPhotoId;
          result.stickersCreated += 1;
        }
        if (ch.action === 'create') {
          await Settings.create({ key: GLOBAL_SETTINGS_KEY, championSticker: stickerId, championStickerChangedAt: stickerId ? now() : null });
          result.settings = 'created';
        } else {
          const before = await Settings.findById(ch.existingId).lean<SettingsRecord>();
          if (stickerId && String(before?.championSticker ?? '') !== String(stickerId)) {
            await Settings.updateOne({ _id: ch.existingId }, { $set: { championSticker: stickerId, championStickerChangedAt: now() } }, { runValidators: true });
            if (before?.championSticker && !(await isPhotoReferenced(conn, before.championSticker))) {
              await Photo.deleteOne({ _id: before.championSticker });
              result.orphansRemoved += 1;
            }
          }
          result.settings = 'updated';
        }
      } catch (error) {
        if (createdPhotoId && !(await isPhotoReferenced(conn, createdPhotoId))) {
          await Photo.deleteOne({ _id: createdPhotoId });
          result.stickersCreated -= 1;
          result.orphansRemoved += 1;
        }
        result.failed = { key: 'champion', error: error instanceof Error ? error.message : String(error) };
      }
    }
  }

  for (const row of plan.rows) {
    const g = await Game.findOne({ key: row.key }).lean<GameRecord>();
    if (!g) continue;
    if (g.sticker) {
      const ph = await Photo.findById(g.sticker).lean<{ kind: string }>();
      if (!ph || ph.kind !== 'sticker') throw new Error(`Verification failed: ${row.key} has an invalid sticker reference`);
    }
    result.verified.push(row.key);
  }
  if (await Game.countDocuments({ key: { $nin: GAME_KEYS } })) throw new Error('Verification failed: a game row has an unknown key');
  if (ch) {
    const all = await Settings.find().lean<SettingsRecord[]>();
    if (all.length > 1 || all.some((s) => s.key !== GLOBAL_SETTINGS_KEY)) throw new Error('Verification failed: settings must be exactly one "global" record');
    const cs = all[0]?.championSticker;
    if (cs) {
      const ph = await Photo.findById(cs).lean<{ kind: string }>();
      if (!ph || ph.kind !== 'sticker') throw new Error('Verification failed: the champion sticker reference is invalid');
      result.verified.push('champion');
    }
  }
  return result;
}
