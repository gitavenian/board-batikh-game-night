import mongoose, { type Connection, type Model, type Types } from 'mongoose';
import { createMissingIndexes, formatIndexReport } from '../../../database/index-verification';
import { registerModels } from '../../../database/models';
import { acceptValidWebp, PhotoProcessingError, processImage, type ProcessedPhoto } from '../../photos/image-processing';
import { isPhotoReferenced } from '../../photos/photo-references';
import { CARD_ID_PATTERN } from '../card-rules';
import type { CardDoc } from '../schemas/card.schema';
import type { PackDoc } from '../schemas/pack.schema';
import { normalizeHeader, type RawWorkbook } from './workbook-reader';

/**
 * Permanent What Do You Meme PHOTO import (approved 2026-12-07) — same procedure as the other imports.
 *
 * Input: a private manifest (JSON or CSV, git-ignored) linking stable card IDs to local image files
 * plus source/rights information, and the approved/rejected ID lists from the Meme workbook.
 *
 * plan  → READ-ONLY. Only rows that are approved in the manifest (Review status "Approved") AND, for
 *         General IDs (WM-PG-###), listed as approved in the workbook's "Photos" sheet. Rejected IDs,
 *         photo ideas and unapproved candidates are never imported. Checks duplicate IDs, duplicate
 *         images (SHA-256), missing files, invalid formats and source/rights information. A valid
 *         static WebP within the meme limits is stored with its exact bytes (the General pack's
 *         approved 1600×1200 preparation is not redone); anything else goes through the approved
 *         processor (processImage 'meme'). Rights information stays in the manifest, not in MongoDB.
 * apply → READY plan + database confirmation; indexes first. Creates Photo (kind meme) + Card
 *         (cardType photo, no language/tone/genre) in the pack's photo pack. Same image on re-import =
 *         unchanged (same Card and Photo _ids). A changed image needs allowUpdates: new Photo, card
 *         re-pointed in place, old Photo removed only when nothing references it. Never deletes cards.
 *         Photo packs stay DISABLED unless enablePacks is given — and even then only packs with at
 *         least one enabled photo card are enabled. Stops at the first failure and removes a Photo it
 *         just created if unreferenced; re-running converges.
 */

export const MEME_PHOTO_PACKS = {
  general: 'What Do You Meme - Photos - General',
  personal: 'What Do You Meme - Photos - Personal',
} as const;

const BOM = String.fromCharCode(0xfeff);
/** Approved photo ID prefixes (2026-12-07): General WM-PG-###, Personal WM-PP-###. */
const GENERAL_ID = /^WM-PG-\d{3,}$/;
const PERSONAL_ID = /^WM-PP-\d{3,}$/;

export interface MemePhotoManifestRow {
  /** Row number in the manifest (1-based, for messages). */
  line: number;
  cardId: string;
  file: string;
  pack: string;
  source: string | null;
  obtainedFrom: string | null;
  creator: string | null;
  licensing: string | null;
  reviewStatus: string | null;
  enabled: boolean | null;
}

const MANIFEST_COLUMNS = {
  cardId: ['image id', 'card id', 'id'],
  file: ['filename', 'file', 'file path', 'path'],
  pack: ['photo pack', 'pack'],
  source: ['original source url', 'source url', 'source'],
  obtainedFrom: ['obtained from'],
  creator: ['creator or copyright owner', 'creator', 'copyright owner'],
  licensing: ['licensing', 'license', 'licence'],
  reviewStatus: ['review status', 'status'],
  enabled: ['enabled', 'on'],
} as const;

/** Minimal RFC 4180 CSV parser (quoted fields, "" escapes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Parses a photo manifest (the review-archive format: manifest.json array or manifest.csv). */
export function parseMemePhotoManifest(text: string, format: 'json' | 'csv'): MemePhotoManifestRow[] {
  let records: Record<string, unknown>[];
  if (format === 'json') {
    const parsed = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text) as unknown;
    const list = Array.isArray(parsed) ? parsed : (parsed as { photos?: unknown }).photos;
    if (!Array.isArray(list)) throw new Error('The JSON manifest must be an array of rows (or { "photos": [...] })');
    records = list as Record<string, unknown>[];
  } else {
    const [header, ...data] = parseCsv(text);
    if (!header) throw new Error('The CSV manifest is empty');
    records = data.map((cells) => Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])));
  }
  return records.map((record, index) => {
    const values = new Map(Object.entries(record).map(([k, v]) => [normalizeHeader(k), v]));
    const get = (aliases: readonly string[]): string | null => {
      for (const a of aliases) {
        const v = values.get(a);
        if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
      }
      return null;
    };
    const enabled = get(MANIFEST_COLUMNS.enabled);
    return {
      line: index + 1,
      cardId: (get(MANIFEST_COLUMNS.cardId) ?? '').toUpperCase(),
      file: get(MANIFEST_COLUMNS.file) ?? '',
      pack: get(MANIFEST_COLUMNS.pack) ?? '',
      source: get(MANIFEST_COLUMNS.source),
      obtainedFrom: get(MANIFEST_COLUMNS.obtainedFrom),
      creator: get(MANIFEST_COLUMNS.creator),
      licensing: get(MANIFEST_COLUMNS.licensing),
      reviewStatus: get(MANIFEST_COLUMNS.reviewStatus),
      enabled: enabled === null ? null : ['true', 'yes', 'on', '1'].includes(enabled.toLowerCase()),
    };
  });
}

export interface PhotoApprovals {
  /** IDs listed as "Approved" in the Meme workbook's Photos sheet. */
  approved: Set<string>;
  /** IDs in the Meme workbook's "Rejected photos" sheet — never imported. */
  rejected: Set<string>;
}

/** Approved / rejected photo IDs from the Meme workbook (sheets "Photos" and "Rejected photos"). */
export function approvalsFromWorkbook(workbook: RawWorkbook): PhotoApprovals {
  const approved = new Set<string>();
  const rejected = new Set<string>();
  for (const sheet of workbook.sheets) {
    const key = normalizeHeader(sheet.name);
    for (const row of sheet.rows) {
      const id = String(row.values['card id'] ?? '').trim().toUpperCase();
      const status = String(row.values['review status'] ?? '').trim().toLowerCase();
      if (!id) continue;
      if (key === 'photos' && status === 'approved') approved.add(id);
      if (key === 'rejected photos' || status === 'rejected') rejected.add(id);
    }
  }
  return { approved, rejected };
}

/** Which photo pack a manifest "Photo pack" value means. */
function packFor(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (v === 'general' || v === MEME_PHOTO_PACKS.general.toLowerCase()) return MEME_PHOTO_PACKS.general;
  if (v === 'personal' || v === MEME_PHOTO_PACKS.personal.toLowerCase()) return MEME_PHOTO_PACKS.personal;
  return null;
}

export interface PlannedMemePhoto {
  line: number;
  cardId: string;
  pack: string;
  file: string;
  input: { bytes: number; width: number; height: number; format: string } | null;
  stored: { width: number; height: number; size: number; sha256: string; mode: 'as-is' | 'converted' } | null;
  existingCardId: string | null;
  action: 'create' | 'update' | 'unchanged' | 'blocked';
  photoAction: 'create' | 'reuse' | 'keep' | 'none';
  reusePhotoId: string | null;
  enabled: boolean;
  issues: string[];
}

export interface MemePhotoPlan {
  database: string;
  rows: PlannedMemePhoto[];
  errors: string[];
  warnings: string[];
  /** Photo packs that --enable-packs would enable (at least one enabled photo card after apply). */
  packsEnableable: string[];
  summary: { create: number; update: number; unchanged: number; blocked: number; photosNew: number; photosReused: number };
  ready: boolean;
  /** Processed bytes per card ID (never printed). */
  photos: Map<string, ProcessedPhoto>;
}

export interface MemePhotoPlanOptions {
  approvals: PhotoApprovals;
  loadFile: (path: string) => Promise<Buffer>;
  imageInfo: (data: Buffer) => Promise<{ width: number; height: number; format: string }>;
}

async function storable(input: Buffer): Promise<{ photo: ProcessedPhoto; mode: 'as-is' | 'converted' }> {
  try {
    return { photo: await acceptValidWebp(input, 'meme'), mode: 'as-is' };
  } catch (error) {
    if (error instanceof PhotoProcessingError && error.code === 'notStorableAsIs') return { photo: await processImage(input, 'meme'), mode: 'converted' };
    throw error;
  }
}

/** READ-ONLY. Never writes and never creates the database. */
export async function planMemePhotoImport(conn: Connection, rows: MemePhotoManifestRow[], options: MemePhotoPlanOptions): Promise<MemePhotoPlan> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const photos = new Map<string, ProcessedPhoto>();
  const db = conn.db!;
  const packDocs = await db.collection('packs').find({ game: 'meme', kind: 'photos' }).toArray();
  const packByName = new Map(packDocs.map((p) => [String(p.name), p]));
  for (const name of Object.values(MEME_PHOTO_PACKS)) if (!packByName.has(name)) errors.push(`Photo pack "${name}" does not exist — run the written content import first`);

  const idCounts = new Map<string, number>();
  for (const r of rows) idCounts.set(r.cardId, (idCounts.get(r.cardId) ?? 0) + 1);
  const shaOwner = new Map<string, string>();
  const planned: PlannedMemePhoto[] = [];

  for (const r of rows) {
    const issues: string[] = [];
    const pack = packFor(r.pack) ?? '';
    if (!r.cardId) issues.push('Card ID is missing');
    else if (!CARD_ID_PATTERN.test(r.cardId)) issues.push(`Card ID "${r.cardId}" must look like WM-PG-001`);
    if ((idCounts.get(r.cardId) ?? 0) > 1) issues.push(`Card ID ${r.cardId} appears more than once in the manifest`);
    if (!pack) issues.push(`Unknown photo pack "${r.pack}" (General or Personal)`);
    else if (pack === MEME_PHOTO_PACKS.general && !GENERAL_ID.test(r.cardId)) issues.push('General photo IDs are WM-PG-###');
    else if (pack === MEME_PHOTO_PACKS.personal && !PERSONAL_ID.test(r.cardId)) issues.push('Personal photo IDs are WM-PP-###');
    // Approval: never rejected; approved in the manifest; General IDs also approved in the workbook.
    if (options.approvals.rejected.has(r.cardId)) issues.push(`${r.cardId} is a REJECTED photo — never imported`);
    if ((r.reviewStatus ?? '').toLowerCase() !== 'approved') issues.push(`not approved in the manifest (review status "${r.reviewStatus ?? ''}")`);
    if (pack === MEME_PHOTO_PACKS.general && !options.approvals.approved.has(r.cardId)) issues.push(`${r.cardId} is not in the workbook's approved General photo list`);
    if (!r.source && !r.obtainedFrom && !r.creator && !r.licensing) issues.push('no source/rights information in the manifest');
    if (!r.file) issues.push('File is missing in the manifest');

    let input: PlannedMemePhoto['input'] = null;
    let stored: PlannedMemePhoto['stored'] = null;
    if (r.file) {
      let data: Buffer | null = null;
      try {
        data = await options.loadFile(r.file);
      } catch {
        issues.push(`image file not found: ${r.file}`);
      }
      if (data) {
        try {
          const info = await options.imageInfo(data);
          input = { bytes: data.length, ...info };
          const { photo, mode } = await storable(data);
          stored = { width: photo.width, height: photo.height, size: photo.size, sha256: photo.sha256, mode };
          const other = shaOwner.get(photo.sha256);
          if (other) issues.push(`same image as ${other}`);
          else {
            shaOwner.set(photo.sha256, r.cardId);
            photos.set(r.cardId, photo);
          }
        } catch (error) {
          issues.push(error instanceof PhotoProcessingError ? `image rejected (${error.code}): ${error.message}` : `image could not be read: ${(error as Error).message}`);
        }
      }
    }

    // Existing card with this ID (identity = game + card ID).
    const existing = r.cardId ? await db.collection('cards').findOne({ game: 'meme', cardId: r.cardId }) : null;
    let existingSha: string | null = null;
    if (existing) {
      if (existing.cardType !== 'photo') issues.push(`${r.cardId} already exists as a ${String(existing.cardType)} card`);
      const ref = existing.photo ? await db.collection('photos').findOne({ _id: existing.photo }, { projection: { kind: 1, sha256: 1 } }) : null;
      if (existing.photo && !ref) issues.push(`existing card's photo ${String(existing.photo)} does not exist (dangling reference)`);
      else if (ref && ref.kind !== 'meme') issues.push(`existing card's photo is a ${String(ref.kind)}, not a meme photo`);
      else if (ref) existingSha = String(ref.sha256);
      const currentPack = await db.collection('packs').findOne({ _id: existing.pack });
      if (currentPack && pack && currentPack.name !== pack) issues.push(`${r.cardId} is in "${String(currentPack.name)}"; moving photos between packs is not supported`);
    }
    // The same image already used by a DIFFERENT card is a duplicate.
    if (stored) {
      const sameImage = await db.collection('photos').findOne({ sha256: stored.sha256, kind: 'meme' }, { projection: { _id: 1 } });
      if (sameImage) {
        const user = await db.collection('cards').findOne({ photo: sameImage._id }, { projection: { cardId: 1 } });
        if (user && user.cardId !== r.cardId) issues.push(`same image as stored card ${String(user.cardId)}`);
      }
    }

    let photoAction: PlannedMemePhoto['photoAction'] = 'none';
    let reusePhotoId: string | null = null;
    if (stored) {
      if (existingSha === stored.sha256) photoAction = 'keep';
      else {
        const same = await db.collection('photos').findOne({ sha256: stored.sha256, kind: 'meme' }, { projection: { _id: 1 } });
        if (same) {
          photoAction = 'reuse';
          reusePhotoId = String(same._id);
        } else photoAction = 'create';
      }
    }
    const blocked = issues.length > 0;
    planned.push({
      line: r.line,
      cardId: r.cardId,
      pack,
      file: r.file,
      input,
      stored,
      existingCardId: existing ? String(existing._id) : null,
      action: blocked ? 'blocked' : !existing ? 'create' : photoAction === 'keep' ? 'unchanged' : 'update',
      photoAction: blocked ? 'none' : photoAction,
      reusePhotoId,
      enabled: r.enabled ?? true,
      issues,
    });
  }

  const missingApproved = [...options.approvals.approved].filter((id) => !rows.some((r) => r.cardId === id));
  if (missingApproved.length) warnings.push(`${missingApproved.length} approved General photo ID(s) have no manifest row: ${missingApproved.slice(0, 10).join(', ')}${missingApproved.length > 10 ? '…' : ''}`);

  const packsEnableable: string[] = [];
  for (const name of Object.values(MEME_PHOTO_PACKS)) {
    const pack = packByName.get(name);
    if (!pack) continue;
    const existingEnabled = await db.collection('cards').countDocuments({ pack: pack._id, cardType: 'photo', enabled: true });
    const incoming = planned.filter((p) => p.pack === name && p.action === 'create' && p.enabled).length;
    if (existingEnabled + incoming > 0 && !pack.enabled) packsEnableable.push(name);
  }

  const count = (a: PlannedMemePhoto['action']) => planned.filter((p) => p.action === a).length;
  const summary = {
    create: count('create'),
    update: count('update'),
    unchanged: count('unchanged'),
    blocked: count('blocked'),
    photosNew: planned.filter((p) => p.photoAction === 'create').length,
    photosReused: planned.filter((p) => p.photoAction === 'reuse').length,
  };
  return { database: db.databaseName, rows: planned, errors, warnings, packsEnableable, summary, ready: errors.length === 0 && summary.blocked === 0, photos };
}

export interface MemePhotoApplyResult {
  created: string[];
  updated: string[];
  unchanged: string[];
  skippedUpdates: string[];
  photosCreated: number;
  photosReused: number;
  orphansRemoved: number;
  packsEnabled: string[];
  failed: { cardId: string; error: string } | null;
  verified: number;
}

/** Writes a READY plan. `confirmDatabase` must equal the connected database name. */
export async function applyMemePhotoImport(
  conn: Connection,
  plan: MemePhotoPlan,
  options: { confirmDatabase: string; allowUpdates?: boolean; enablePacks?: boolean; now?: () => Date },
): Promise<MemePhotoApplyResult> {
  if (!plan.ready) throw new Error('Refusing to apply: the plan is not ready (see preview errors/blocked rows)');
  if (options.confirmDatabase !== conn.db!.databaseName || plan.database !== conn.db!.databaseName) {
    throw new Error(`Refusing to apply: confirmation "${options.confirmDatabase}" does not match the connected database "${conn.db!.databaseName}"`);
  }
  const now = options.now ?? (() => new Date());
  registerModels(conn);
  const Photo = conn.models.Photo!;
  const Card = conn.models.Card as Model<CardDoc>;
  const Pack = conn.models.Pack as Model<PackDoc>;
  const indexes = await createMissingIndexes(conn);
  if (!indexes.report.ok || indexes.failed.length) throw new Error(`Refusing to apply: indexes not ready\n${formatIndexReport(indexes.report)}`);
  const packIds = new Map((await Pack.find({ game: 'meme', kind: 'photos' }).lean()).map((p) => [p.name, p._id as Types.ObjectId]));

  const result: MemePhotoApplyResult = { created: [], updated: [], unchanged: [], skippedUpdates: [], photosCreated: 0, photosReused: 0, orphansRemoved: 0, packsEnabled: [], failed: null, verified: 0 };
  for (const row of plan.rows) {
    if (row.action === 'unchanged') {
      result.unchanged.push(row.cardId);
      continue;
    }
    if (row.action === 'update' && !options.allowUpdates) {
      result.skippedUpdates.push(row.cardId);
      continue;
    }
    let createdPhotoId: Types.ObjectId | null = null;
    try {
      let photoId: Types.ObjectId;
      if (row.photoAction === 'reuse') {
        photoId = new mongoose.Types.ObjectId(row.reusePhotoId!);
        result.photosReused += 1;
      } else {
        const created = await Photo.create(plan.photos.get(row.cardId)!);
        createdPhotoId = created._id as Types.ObjectId;
        photoId = createdPhotoId;
        result.photosCreated += 1;
      }
      if (row.action === 'create') {
        // Photo cards: no language (pack has none), no tone, no genre, no translation.
        await Card.create({ cardId: row.cardId, pack: packIds.get(row.pack), game: 'meme', cardType: 'photo', photo: photoId, enabled: row.enabled, createdAt: now() });
        result.created.push(row.cardId);
      } else {
        const doc = await Card.findById(row.existingCardId);
        if (!doc) throw new Error('card disappeared since the preview');
        const oldPhoto = doc.photo as Types.ObjectId | null;
        doc.set('photo', photoId);
        await doc.save();
        result.updated.push(row.cardId);
        if (oldPhoto && String(oldPhoto) !== String(photoId) && !(await isPhotoReferenced(conn, oldPhoto))) {
          await Photo.deleteOne({ _id: oldPhoto });
          result.orphansRemoved += 1;
        }
      }
    } catch (error) {
      if (createdPhotoId && !(await isPhotoReferenced(conn, createdPhotoId))) {
        await Photo.deleteOne({ _id: createdPhotoId });
        result.photosCreated -= 1;
        result.orphansRemoved += 1;
      }
      result.failed = { cardId: row.cardId, error: error instanceof Error ? error.message : String(error) };
      break;
    }
  }

  // Packs: never enabled while empty; enabled only on explicit request.
  if (options.enablePacks && !result.failed) {
    for (const [name, id] of packIds) {
      const enabledPhotos = await Card.countDocuments({ pack: id, cardType: 'photo', enabled: true });
      if (enabledPhotos > 0) {
        const r = await Pack.updateOne({ _id: id, enabled: false }, { $set: { enabled: true } });
        if (r.modifiedCount) result.packsEnabled.push(name);
      }
    }
  }

  const processed = new Set([...result.created, ...result.updated, ...result.unchanged]);
  for (const row of plan.rows) {
    if (row.action === 'blocked') continue;
    if (result.failed && !processed.has(row.cardId)) continue; // not reached / the failed row itself
    const card = await Card.findOne({ game: 'meme', cardId: row.cardId }).lean();
    if (!card) {
      if (!result.failed) throw new Error(`Verification failed: ${row.cardId} is missing`);
      continue;
    }
    const ph = await Photo.findById(card.photo).lean<{ kind: string; sha256: string }>();
    if (!ph || ph.kind !== 'meme') throw new Error(`Verification failed: ${row.cardId} has an invalid photo reference`);
    if (!result.skippedUpdates.includes(row.cardId) && ph.sha256 !== row.stored!.sha256 && result.failed?.cardId !== row.cardId) {
      if (result.created.includes(row.cardId) || result.updated.includes(row.cardId) || result.unchanged.includes(row.cardId)) {
        throw new Error(`Verification failed: ${row.cardId} photo differs from the plan`);
      }
    }
    result.verified += 1;
  }
  for (const id of packIds.values()) {
    const p = await Pack.findById(id).lean();
    const n = await Card.countDocuments({ pack: id, cardType: 'photo', enabled: true });
    if (p?.enabled && n === 0) throw new Error(`Verification failed: photo pack "${p.name}" is enabled but empty`);
  }
  return result;
}
