import { GAME_DISPLAY_NAMES, type GameKey } from '@board-batikh/shared';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import mongoose, { type Connection, type Types } from 'mongoose';
import { readWorkbook } from './import/workbook-reader';
import { arabicOf, arabicProblem, checkCardTranslation, translationSources, type StoredArabic, type TranslatableCard, type TranslationField } from './translation-check';

/**
 * Arabic translation workbooks for ENGLISH cards (2026-12-09).
 *
 * EXPORT (read-only): one workbook per game listing every English card that still lacks a complete,
 * valid Arabic translation, with the exact English text, card ID, pack, type, tone and — per field —
 * the English source and an Arabic column to fill. Existing VALID translations are pre-filled and
 * locked (grey) so they are not overwritten by accident; invalid ones are shown in "Current Arabic
 * (needs fixing)". A per-row source hash detects stale workbooks (English changed after export).
 *
 * IMPORT (translation-only): matches (game, card ID), checks the English still equals the export,
 * validates placeholders / he-she switches / blanks, and only ever writes `translationAr` fields —
 * never text, packs, IDs, restrictions or anything else. Valid existing translations change only
 * with explicit "allow updates". Preview first; apply needs a database confirmation (+ verified
 * backup, enforced by the caller).
 */

export const TRANSLATION_SHEET = 'Translations';
export const FORMAT_TAG = 'board-batikh-arabic-translations v1';

const FIELD_LABEL: Record<GameKey, Partial<Record<TranslationField, string>>> = {
  cah: { text: 'Card text' },
  meme: { text: 'Caption' },
  quiplash: { text: 'Prompt', safetyQuip1: 'Safety Quip 1', safetyQuip2: 'Safety Quip 2', safetyQuip3: 'Safety Quip 3' },
  herd: { text: 'Question' },
  fishy: { text: 'Question', answer: 'Answer' },
  eay: { text: 'Question / help topic' },
  wavelength: { leftEnd: 'Left end', rightEnd: 'Right end', clue: 'Warm-up clue' },
  hues: {},
};

/** Arabic column header per field — the same names the content importer already accepts. */
const ARABIC_HEADER: Record<TranslationField, string> = {
  text: 'Arabic translation',
  answer: 'Arabic answer',
  leftEnd: 'Arabic left end',
  rightEnd: 'Arabic right end',
  clue: 'Arabic clue',
  safetyQuip1: 'Safety Quip 1 Arabic',
  safetyQuip2: 'Safety Quip 2 Arabic',
  safetyQuip3: 'Safety Quip 3 Arabic',
};

export const TRANSLATION_GAMES: GameKey[] = ['cah', 'meme', 'quiplash', 'herd', 'fishy', 'eay', 'wavelength'];

export interface EnglishCard extends TranslatableCard {
  _id: Types.ObjectId;
  cardId: string;
  packName: string;
  tone: string | null;
  translationAr: StoredArabic | null;
}

export function sourceHash(card: TranslatableCard): string {
  return createHash('sha256').update(JSON.stringify(translationSources(card))).digest('hex').slice(0, 16);
}

/** English cards (card packs with language en; Meme photos excluded) of one game. */
export async function loadEnglishCards(conn: Connection, game: GameKey): Promise<EnglishCard[]> {
  const packs = await conn.db!.collection('packs').find({ game, language: 'en', kind: { $ne: 'photos' } }, { projection: { name: 1 } }).toArray();
  const packName = new Map(packs.map((p) => [String(p._id), String(p.name)]));
  const cards = await conn
    .db!.collection('cards')
    .find({ game, pack: { $in: packs.map((p) => p._id) }, cardType: { $ne: 'photo' } }, { projection: { cardId: 1, pack: 1, game: 1, cardType: 1, text: 1, answer: 1, leftEnd: 1, rightEnd: 1, clue: 1, safetyQuips: 1, tone: 1, translationAr: 1 } })
    .sort({ cardId: 1 })
    .toArray();
  return cards.map((c) => ({ ...(c as unknown as EnglishCard), packName: packName.get(String(c.pack)) ?? '?' }));
}

export interface GameAudit {
  game: GameKey;
  englishCards: number;
  complete: number;
  none: number;
  partial: number;
  invalid: number;
  fieldsTotal: number;
  fieldsMissing: number;
  fieldsInvalid: number;
  fieldsNeedingWork: number;
  statusCounts: Record<string, number>;
  /** Intentional exceptions (native Arabic/Armenian packs, Meme photos) — counted, never translated. */
  exceptions: { nativeArabicCards: number; armenianCards: number; memePhotos: number };
}

export async function auditGame(conn: Connection, game: GameKey): Promise<GameAudit> {
  const cards = await loadEnglishCards(conn, game);
  const a: GameAudit = { game, englishCards: cards.length, complete: 0, none: 0, partial: 0, invalid: 0, fieldsTotal: 0, fieldsMissing: 0, fieldsInvalid: 0, fieldsNeedingWork: 0, statusCounts: {}, exceptions: { nativeArabicCards: 0, armenianCards: 0, memePhotos: 0 } };
  for (const c of cards) {
    const r = checkCardTranslation(c, c.translationAr);
    a[r.state] += 1;
    a.fieldsTotal += r.fields.length;
    a.fieldsMissing += r.fields.filter((f) => f.state === 'missing').length;
    a.fieldsInvalid += r.fields.filter((f) => f.state === 'invalid').length;
    const s = c.translationAr?.status ?? 'none';
    a.statusCounts[s] = (a.statusCounts[s] ?? 0) + 1;
  }
  a.fieldsNeedingWork = a.fieldsMissing + a.fieldsInvalid;
  const packsBy = async (language: string) => (await conn.db!.collection('packs').find({ game, language }, { projection: { _id: 1 } }).toArray()).map((p) => p._id);
  a.exceptions.nativeArabicCards = await conn.db!.collection('cards').countDocuments({ game, pack: { $in: await packsBy('ar') } });
  a.exceptions.armenianCards = await conn.db!.collection('cards').countDocuments({ game, pack: { $in: await packsBy('hy') } });
  a.exceptions.memePhotos = game === 'meme' ? await conn.db!.collection('cards').countDocuments({ game, cardType: 'photo' }) : 0;
  return a;
}

const INSTRUCTIONS = (game: GameKey) => [
  [`Board Batikh — Arabic translations — ${GAME_DISPLAY_NAMES[game]}`],
  [FORMAT_TAG],
  [''],
  ['What to do'],
  ['• Fill ONLY the yellow "… Arabic" columns on the Translations sheet. Do not edit Card ID, Pack, English or hash columns.'],
  ['• Grey Arabic cells already hold a valid saved translation — leave them unless you mean to change it (changes need explicit approval when imported).'],
  ['• "Current Arabic (needs fixing)" shows a saved translation that is invalid — write the corrected version in the Arabic column.'],
  ['• Leave a cell empty if you are not translating it yet — empty never deletes anything.'],
  [''],
  ['Writing rules'],
  ['• Keep every player placeholder exactly as in the English: {player}, {player2}, … (the same set of players).'],
  ['• He/she wording uses a switch: {player:he-form|she-form} — write the Arabic masculine and feminine forms after the colon. Arabic {player} sentences should use switches where the wording changes.'],
  ['• Fields without placeholders in English (answers, Safety Quips, warm-up clues…) must not contain {player}.'],
  ['• Cards Against Humanity black cards: keep the same number of blanks ___ as the English card.'],
  ['• Keep the tone (Family / General / Dark / Personal). Natural Arabic, not word-for-word. Wavelength ends keep their left/right meaning.'],
  ['• Arabic only — never translate into Armenian.'],
];

/** Builds the workbook for one game (cards that still need work). Returns null when nothing is missing. */
export async function buildTranslationWorkbook(conn: Connection, game: GameKey, exportedAt: Date): Promise<{ buffer: Buffer; cards: number; fieldsMissing: number; fieldsInvalid: number; fingerprint: string } | null> {
  const all = await loadEnglishCards(conn, game);
  const todo = all.map((c) => ({ c, r: checkCardTranslation(c, c.translationAr) })).filter((x) => x.r.state !== 'complete');
  if (!todo.length) return null;
  const fields = (Object.keys(FIELD_LABEL[game]) as TranslationField[]).filter((f) => todo.some((x) => x.r.fields.some((g) => g.field === f)));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Board Batikh';
  wb.created = exportedAt;
  const ins = wb.addWorksheet('Instructions');
  INSTRUCTIONS(game).forEach((row) => ins.addRow(row));
  ins.getColumn(1).width = 140;
  ins.getRow(1).font = { bold: true, size: 14 };
  const sheet = wb.addWorksheet(TRANSLATION_SHEET, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
  const headers = ['Card ID', 'Pack', 'Card type', 'Tone', 'Status', 'Fields to translate', 'Requirements'];
  for (const f of fields) headers.push(`${FIELD_LABEL[game][f]} (English)`, ARABIC_HEADER[f], `${FIELD_LABEL[game][f]} — current Arabic (needs fixing)`);
  headers.push('Source hash');
  sheet.addRow(headers);
  sheet.getRow(1).font = { bold: true };
  let fieldsMissing = 0;
  let fieldsInvalid = 0;
  const hashes: string[] = [];
  for (const { c, r } of todo) {
    const needs = r.fields.filter((f) => f.state !== 'complete');
    fieldsMissing += needs.filter((f) => f.state === 'missing').length;
    fieldsInvalid += needs.filter((f) => f.state === 'invalid').length;
    const reqs = new Set<string>();
    for (const f of r.fields) {
      if (/\{player/.test(f.english)) reqs.add('keep the same {player…} placeholders');
      if (f.english.includes('___')) reqs.add('keep the ___ blanks');
    }
    for (const f of needs) if (f.problem) reqs.add(`${FIELD_LABEL[game][f.field] ?? f.field}: ${f.problem}`);
    const hash = sourceHash(c);
    hashes.push(`${c.cardId}:${hash}`);
    const row: (string | null)[] = [c.cardId, c.packName, c.cardType, c.tone ?? '', r.state === 'none' ? 'missing' : r.state, needs.map((f) => FIELD_LABEL[game][f.field] ?? f.field).join(', '), [...reqs].join(' · ')];
    for (const f of fields) {
      const check = r.fields.find((g) => g.field === f);
      if (!check) row.push('—', null, null);
      else row.push(check.english, check.state === 'complete' ? check.arabic : null, check.state === 'invalid' ? check.arabic : null);
    }
    row.push(hash);
    const added = sheet.addRow(row);
    fields.forEach((f, i) => {
      const check = r.fields.find((g) => g.field === f);
      const arCell = added.getCell(8 + i * 3 + 1);
      arCell.alignment = { readingOrder: 'rtl', horizontal: 'right', wrapText: true };
      if (!check) arCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEEEEE' } };
      else if (check.state === 'complete') {
        arCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDDDDD' } };
        arCell.protection = { locked: true };
      } else {
        arCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF4C2' } };
        arCell.protection = { locked: false };
      }
    });
  }
  sheet.columns.forEach((col, i) => (col.width = i < 7 ? [12, 26, 11, 10, 10, 22, 40][i] : 40));
  const fingerprint = createHash('sha256').update(hashes.join('\n')).digest('hex');
  const man = wb.addWorksheet('Manifest');
  man.addRows([
    ['Key', 'Value'],
    ['Format', FORMAT_TAG],
    ['Game', game],
    ['Exported at', exportedAt.toISOString()],
    ['Cards', todo.length],
    ['Missing fields', fieldsMissing],
    ['Invalid fields', fieldsInvalid],
    ['Source fingerprint', fingerprint],
  ]);
  return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), cards: todo.length, fieldsMissing, fieldsInvalid, fingerprint };
}

// ───────────── translation-only import ─────────────

export type TranslationRowStatus = 'new' | 'updated' | 'unchanged' | 'incomplete' | 'error';
export interface TranslationPreviewRow {
  row: number;
  cardId: string;
  status: TranslationRowStatus;
  newFields: number;
  updatedFields: number;
  unchangedFields: number;
  stillMissing: number;
  issues: string[];
}
export interface TranslationPreview {
  game: GameKey;
  rows: TranslationPreviewRow[];
  totals: { rows: number; newFields: number; updatedFields: number; unchangedFields: number; stillMissing: number; errors: number; staleRows: number };
  ready: boolean;
  problems: string[];
  /** Planned writes (card _id → full translationAr after merge). */
  writes: { id: string; cardId: string; expectedUpdatedAt: string | null; translationAr: StoredArabic; updatesExisting: boolean }[];
  fingerprint: string;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export async function previewTranslationImport(conn: Connection, file: Uint8Array, expectedGame?: GameKey): Promise<TranslationPreview> {
  const raw = await readWorkbook(Buffer.from(file));
  const problems: string[] = [];
  const manifest = raw.sheets.find((s) => norm(s.name) === 'manifest');
  const mvals = new Map((manifest?.rows ?? []).map((r) => [norm(String(r.values.key ?? '')), String(r.values.value ?? '').trim()]));
  if (manifest && mvals.get('format') !== undefined && mvals.get('format') !== FORMAT_TAG) problems.push('Not a Board Batikh translation workbook (format tag)');
  const game = (mvals.get('game') as GameKey | undefined) ?? expectedGame;
  if (!game || !TRANSLATION_GAMES.includes(game)) return { game: (expectedGame ?? 'cah') as GameKey, rows: [], totals: { rows: 0, newFields: 0, updatedFields: 0, unchangedFields: 0, stillMissing: 0, errors: 1, staleRows: 0 }, ready: false, problems: [...problems, 'Unknown game — use a workbook exported from Board Batikh'], writes: [], fingerprint: '' };
  if (expectedGame && expectedGame !== game) problems.push(`This workbook is for ${GAME_DISPLAY_NAMES[game]}, not ${GAME_DISPLAY_NAMES[expectedGame]}`);
  const sheet = raw.sheets.find((s) => norm(s.name) === norm(TRANSLATION_SHEET));
  if (!sheet) problems.push(`Missing the "${TRANSLATION_SHEET}" sheet`);
  const headers = (sheet?.headers ?? []).map((h) => norm(String(h ?? '')));
  const col = (name: string) => headers.indexOf(norm(name));
  const idCol = col('card id');
  const hashCol = col('source hash');
  if (sheet && (idCol < 0 || hashCol < 0)) problems.push('Missing the "Card ID" or "Source hash" column');
  const cards = new Map((await loadEnglishCards(conn, game)).map((c) => [c.cardId, c]));
  const updatedAt = new Map((await conn.db!.collection('cards').find({ game }, { projection: { cardId: 1, updatedAt: 1 } }).toArray()).map((c) => [String(c.cardId), c.updatedAt ? new Date(c.updatedAt).toISOString() : null]));
  const rows: TranslationPreviewRow[] = [];
  const writes: TranslationPreview['writes'] = [];
  const seenIds = new Set<string>();
  let staleRows = 0;
  for (const r of sheet && idCol >= 0 ? sheet.rows : []) {
    const cardId = String(r.values['card id'] ?? '').trim().toUpperCase();
    if (!cardId) continue;
    const issues: string[] = [];
    const out: TranslationPreviewRow = { row: r.rowNumber, cardId, status: 'unchanged', newFields: 0, updatedFields: 0, unchangedFields: 0, stillMissing: 0, issues };
    rows.push(out);
    if (seenIds.has(cardId)) {
      issues.push('duplicate card ID in the workbook');
      out.status = 'error';
      continue;
    }
    seenIds.add(cardId);
    const card = cards.get(cardId);
    if (!card) {
      issues.push('no English card with this ID in this game');
      out.status = 'error';
      continue;
    }
    if (String(r.values['source hash'] ?? '').trim() !== sourceHash(card)) {
      issues.push('the English card changed after this workbook was exported (stale) — export again');
      out.status = 'error';
      staleRows += 1;
      continue;
    }
    const merged: StoredArabic = { ...(card.translationAr ?? {}), safetyQuips: [...(card.translationAr?.safetyQuips ?? [])] };
    let updatesExisting = false;
    for (const { field, english } of translationSources(card)) {
      const c = col(ARABIC_HEADER[field]);
      const value = c >= 0 ? String(r.values[norm(ARABIC_HEADER[field])] ?? '').trim() : '';
      const current = arabicOf(card.translationAr, field);
      const currentValid = current ? !arabicProblem(card, field, english, current) : false;
      if (!value) {
        if (!currentValid) out.stillMissing += 1;
        else out.unchangedFields += 1;
        continue;
      }
      const problem = arabicProblem(card, field, english, value);
      if (problem) {
        issues.push(`${FIELD_LABEL[game][field] ?? field}: ${problem}`);
        continue;
      }
      if (current === value) {
        out.unchangedFields += 1;
        continue;
      }
      if (currentValid) {
        out.updatedFields += 1;
        updatesExisting = true;
      } else out.newFields += 1;
      const m = /^safetyQuip(\d)$/.exec(field);
      if (m) {
        const quips = merged.safetyQuips ?? [];
        while (quips.length < (card.safetyQuips?.length ?? 0)) quips.push(null);
        quips[Number(m[1]) - 1] = value;
        merged.safetyQuips = quips;
      } else (merged as Record<string, unknown>)[field] = value;
    }
    if (!(card.safetyQuips?.length)) delete merged.safetyQuips;
    if (issues.length) out.status = 'error';
    else if (out.newFields || out.updatedFields) {
      out.status = out.updatedFields ? 'updated' : 'new';
      const complete = checkCardTranslation(card, merged).state === 'complete';
      if (!complete) out.status = out.updatedFields ? 'updated' : 'incomplete';
      writes.push({ id: String(card._id), cardId, expectedUpdatedAt: updatedAt.get(cardId) ?? null, translationAr: { ...merged, status: 'edited' }, updatesExisting });
    } else if (out.stillMissing) out.status = 'incomplete';
  }
  const totals = {
    rows: rows.length,
    newFields: rows.reduce((n, r) => n + r.newFields, 0),
    updatedFields: rows.reduce((n, r) => n + r.updatedFields, 0),
    unchangedFields: rows.reduce((n, r) => n + r.unchangedFields, 0),
    stillMissing: rows.reduce((n, r) => n + r.stillMissing, 0),
    errors: rows.filter((r) => r.status === 'error').length,
    staleRows,
  };
  const fingerprint = createHash('sha256').update(JSON.stringify([game, writes])).digest('hex');
  return { game, rows, totals, ready: problems.length === 0 && totals.errors === 0, problems, writes, fingerprint };
}

/** Writes ONLY translationAr of matched cards (optimistic: card unchanged since the preview). */
export async function applyTranslationImport(conn: Connection, preview: TranslationPreview, opts: { confirmDatabase: string; allowUpdates?: boolean }): Promise<{ written: number; skippedUpdates: number }> {
  if (opts.confirmDatabase !== conn.db!.databaseName) throw new Error('Translation import refused: the confirmation does not name the connected database');
  if (!preview.ready) throw new Error('Translation import refused: the preview has errors');
  const cards = conn.db!.collection('cards');
  let written = 0;
  let skippedUpdates = 0;
  for (const w of preview.writes) {
    if (w.updatesExisting && !opts.allowUpdates) {
      skippedUpdates += 1;
      continue;
    }
    const filter: Record<string, unknown> = { _id: new mongoose.Types.ObjectId(w.id), cardId: w.cardId };
    if (w.expectedUpdatedAt) filter.updatedAt = new Date(w.expectedUpdatedAt);
    const r = await cards.updateOne(filter, { $set: { translationAr: w.translationAr, updatedAt: new Date() } });
    if (!r.matchedCount) throw new Error(`Translation import stopped: card ${w.cardId} changed since the preview (${written} written before it — re-run the preview; re-running is safe)`);
    written += 1;
  }
  return { written, skippedUpdates };
}
