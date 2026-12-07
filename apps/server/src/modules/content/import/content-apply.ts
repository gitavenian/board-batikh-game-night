import type { GameKey } from '@board-batikh/shared';
import type { Connection, HydratedDocument, Model, Types } from 'mongoose';
import { createMissingIndexes, formatIndexReport } from '../../../database/index-verification';
import { registerModels } from '../../../database/models';
import type { CardDoc } from '../schemas/card.schema';
import type { PackDoc } from '../schemas/pack.schema';
import { loadExistingContent } from './content-import.service';
import { computeImportPreview, type CardPreviewRow, type ImportPreview, type TranslationData } from './import-preview';
import { readWorkbook } from './workbook-reader';

/**
 * Safe, repeatable content import (same procedure as the Player and Game imports).
 *
 * plan  → READ-ONLY: every workbook is previewed against the database (identity = game + card ID).
 * apply → only a READY plan (0 errors in every workbook) with a matching database confirmation.
 *         Indexes first. New packs/cards are created; changes to existing packs/cards need
 *         allowUpdates and are written IN PLACE (same _id → Seen/Asked records stay attached).
 *         Before each update the stored values are compared with the preview: anything changed in
 *         between is a conflict and stops the import. Nothing is ever deleted. Stops at the first
 *         failure; everything written so far is complete and valid, and re-running converges.
 */

export interface ContentWorkbookInput {
  /** Display name of the file (never its contents). */
  file: string;
  game: GameKey;
  data: Uint8Array;
}

export interface ContentWorkbookPlan {
  file: string;
  game: GameKey;
  preview: ImportPreview;
}

export interface ContentImportPlan {
  database: string;
  workbooks: ContentWorkbookPlan[];
  errors: string[];
  ready: boolean;
}

/** READ-ONLY. Never writes and never creates the database. */
export async function planContentImport(conn: Connection, inputs: ContentWorkbookInput[]): Promise<ContentImportPlan> {
  registerModels(conn);
  const errors: string[] = [];
  const games = inputs.map((i) => i.game);
  for (const g of new Set(games)) if (games.filter((x) => x === g).length > 1) errors.push(`More than one workbook for game "${g}"`);
  const workbooks: ContentWorkbookPlan[] = [];
  for (const input of inputs) {
    const workbook = await readWorkbook(input.data);
    const existing = await loadExistingContent(conn.models.Pack as Model<PackDoc>, conn.models.Card as Model<CardDoc>, input.game);
    workbooks.push({ file: input.file, game: input.game, preview: computeImportPreview(input.game, workbook, existing) });
  }
  return { database: conn.db!.databaseName, workbooks, errors, ready: errors.length === 0 && workbooks.every((w) => w.preview.ready) };
}

export interface ContentApplyResult {
  packs: { created: number; updated: number; unchanged: number };
  cards: { created: number; updated: number; unchanged: number };
  /** "game:key" of rows that needed --allow-updates and were skipped. */
  skippedUpdates: string[];
  failed: { file: string; key: string; error: string } | null;
  verifiedPacks: number;
  verifiedCards: number;
}

const INSERT_CHUNK = 500;

function translationDoc(t: TranslationData | undefined, status: 'pending' | 'edited'): Record<string, unknown> {
  return { ...(t ?? {}), status };
}

function newCardDoc(row: CardPreviewRow, game: GameKey, packId: Types.ObjectId, english: boolean, now: Date): Record<string, unknown> {
  const d = row.data;
  const doc: Record<string, unknown> = {
    cardId: row.cardId,
    pack: packId,
    game,
    cardType: row.cardType,
    enabled: d.enabled ?? true,
    // English cards: Arabic translation saved with the card; blank = pending (generated later in /admin).
    translationAr: english ? translationDoc(d.translationAr, d.translationAr ? 'edited' : 'pending') : null,
    createdAt: row.createdAt ? new Date(row.createdAt) : now,
  };
  for (const f of ['text', 'safetyQuips', 'answer', 'leftEnd', 'rightEnd', 'clue', 'targetPercent', 'tone', 'fillTiming'] as const) {
    if (d[f] !== undefined) doc[f] = d[f];
  }
  return doc;
}

/** Current stored value of a preview change field, for the conflict check. */
function currentValue(doc: HydratedDocument<CardDoc>, field: string, packNameById: Map<string, string>): unknown {
  if (field === 'pack') return packNameById.get(String(doc.pack));
  if (field.startsWith('translationAr.')) {
    const sub = field.slice('translationAr.'.length) as keyof TranslationData;
    const v = (doc.translationAr as Record<string, unknown> | null | undefined)?.[sub];
    return Array.isArray(v) ? (v.length ? [...v] : undefined) : (v ?? undefined);
  }
  const v = (doc as unknown as Record<string, unknown>)[field];
  if (Array.isArray(v)) return v.length ? [...v] : undefined;
  return v === null ? undefined : v;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Writes a READY plan. `confirmDatabase` must equal the connected database name. */
export async function applyContentImport(
  conn: Connection,
  plan: ContentImportPlan,
  options: { confirmDatabase: string; allowUpdates?: boolean; now?: () => Date },
): Promise<ContentApplyResult> {
  if (!plan.ready) throw new Error('Refusing to apply: the plan is not ready (see preview errors)');
  if (options.confirmDatabase !== conn.db!.databaseName || plan.database !== conn.db!.databaseName) {
    throw new Error(`Refusing to apply: confirmation "${options.confirmDatabase}" does not match the connected database "${conn.db!.databaseName}"`);
  }
  const now = options.now ?? (() => new Date());
  registerModels(conn);
  const Pack = conn.models.Pack as Model<PackDoc>;
  const Card = conn.models.Card as Model<CardDoc>;

  const indexes = await createMissingIndexes(conn);
  if (!indexes.report.ok || indexes.failed.length) throw new Error(`Refusing to apply: indexes not ready\n${formatIndexReport(indexes.report)}`);

  const result: ContentApplyResult = {
    packs: { created: 0, updated: 0, unchanged: 0 },
    cards: { created: 0, updated: 0, unchanged: 0 },
    skippedUpdates: [],
    failed: null,
    verifiedPacks: 0,
    verifiedCards: 0,
  };

  /** "game:cardId" of every card this run created or updated (verified field by field). */
  const written = new Set<string>();

  outer: for (const wb of plan.workbooks) {
    const { game, preview } = wb;
    let key = '';
    try {
      // 1. Packs
      for (const row of preview.packs) {
        key = `pack "${row.name}"`;
        if (row.status === 'unchanged') result.packs.unchanged += 1;
        else if (row.status === 'new') {
          await Pack.create(row.result!);
          result.packs.created += 1;
        } else if (row.status === 'updated') {
          if (!options.allowUpdates) {
            result.skippedUpdates.push(`${game}:pack ${row.name}`);
            continue;
          }
          const doc = await Pack.findOne({ name: row.name });
          if (!doc) throw new Error('pack disappeared since the preview');
          for (const c of row.changes) {
            if (!same((doc as unknown as Record<string, unknown>)[c.field], c.from)) throw new Error(`conflict: ${c.field} changed since the preview`);
            doc.set(c.field, c.to);
          }
          await doc.save();
          result.packs.updated += 1;
        }
      }
      const gamePacks = await Pack.find({ game }).lean();
      const packIdByName = new Map(gamePacks.map((p) => [p.name, p._id as Types.ObjectId]));
      const packNameById = new Map(gamePacks.map((p) => [String(p._id), p.name]));
      const langByName = new Map(gamePacks.map((p) => [p.name, p.language]));

      // 2. New cards (ordered batches: stops at the first failure)
      const created = preview.cards.filter((r) => r.status === 'new');
      for (let i = 0; i < created.length; i += INSERT_CHUNK) {
        const chunk = created.slice(i, i + INSERT_CHUNK);
        key = `cards ${chunk[0]!.cardId}…${chunk[chunk.length - 1]!.cardId}`;
        const docs = chunk.map((r) => {
          const packId = packIdByName.get(r.pack);
          if (!packId) throw new Error(`pack "${r.pack}" not found for ${r.cardId}`);
          return newCardDoc(r, game, packId, langByName.get(r.pack) === 'en', now());
        });
        try {
          await Card.insertMany(docs, { ordered: true });
          result.cards.created += docs.length;
          for (const r of chunk) written.add(`${game}:${r.cardId}`);
        } catch (error) {
          const inserted = (error as { insertedDocs?: unknown[] }).insertedDocs?.length ?? 0;
          result.cards.created += inserted;
          throw error;
        }
      }

      // 3. Updates in place (same _id), with a conflict check against the preview
      for (const row of preview.cards) {
        if (row.status === 'unchanged') {
          result.cards.unchanged += 1;
          continue;
        }
        if (row.status !== 'updated') continue;
        key = row.cardId;
        if (!options.allowUpdates) {
          result.skippedUpdates.push(`${game}:${row.cardId}`);
          continue;
        }
        const doc = await Card.findOne({ game, cardId: row.cardId });
        if (!doc) throw new Error('card disappeared since the preview');
        for (const c of row.changes) {
          if (!same(currentValue(doc, c.field, packNameById), c.from)) throw new Error(`conflict: ${c.field} changed since the preview`);
        }
        for (const c of row.changes) {
          if (c.field === 'pack') {
            const packId = packIdByName.get(String(c.to));
            if (!packId) throw new Error(`pack "${String(c.to)}" not found`);
            doc.set('pack', packId);
          } else if (c.field.startsWith('translationAr.')) {
            if (!doc.translationAr) doc.set('translationAr', { status: 'edited' });
            doc.set(c.field, c.to);
            doc.set('translationAr.status', 'edited');
          } else doc.set(c.field, c.to);
        }
        await doc.save(); // full validation incl. card rules
        result.cards.updated += 1;
        written.add(`${game}:${row.cardId}`);
      }
    } catch (error) {
      result.failed = { file: wb.file, key, error: error instanceof Error ? error.message : String(error) };
      break outer;
    }
  }

  // 4. Verification of everything the plan covers
  for (const wb of plan.workbooks) {
    const packs = await Pack.find({ game: wb.game }).lean();
    const byName = new Map(packs.map((p) => [p.name, p]));
    const nameById = new Map(packs.map((p) => [String(p._id), p.name]));
    for (const row of wb.preview.packs) if (byName.has(row.name)) result.verifiedPacks += 1;
    for (const row of wb.preview.cards) {
      const key = `${wb.game}:${row.cardId}`;
      const card = await Card.findOne({ game: wb.game, cardId: row.cardId }).lean();
      if (!card) {
        if (!result.failed) throw new Error(`Verification failed: ${row.cardId} is missing`);
        continue; // not reached because of the reported failure
      }
      if (written.has(key) || row.status === 'unchanged') {
        if (nameById.get(String(card.pack)) !== row.pack) throw new Error(`Verification failed: ${row.cardId} is not in pack "${row.pack}"`);
        for (const f of ['text', 'tone', 'answer', 'leftEnd', 'rightEnd', 'clue', 'fillTiming'] as const) {
          if (row.data[f] !== undefined && (card as Record<string, unknown>)[f] !== row.data[f]) throw new Error(`Verification failed: ${row.cardId} ${f} differs`);
        }
        result.verifiedCards += 1;
      }
    }
  }
  return result;
}
