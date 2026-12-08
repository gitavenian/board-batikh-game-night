import { isGameKey, type GameKey, type Language } from '@board-batikh/shared';
import { CARD_ID_PATTERN, fieldsOf, validateCardFields, type CardField, type CardFieldsInput } from '../card-rules';
import {
  CARD_COLUMNS,
  CARD_SHEETS,
  FILL_TIMING_ALIASES,
  gameFromName,
  IGNORED_CARD_COLUMNS,
  LANGUAGE_ALIASES,
  MULTI_VALUE_SEPARATOR,
  normalizeCardType,
  normalizePackName,
  PACK_COLUMNS,
  PACKS_SHEET,
  SKIPPED_SHEETS,
} from './mapping';
import { normalizeHeader, type CellValue, type RawRow, type RawSheet, type RawWorkbook } from './workbook-reader';

/**
 * Excel import preview (ux-ui.md /admin "What will change": new / updated / unchanged / errors).
 * Pure: takes the parsed workbook + existing data of the game, returns a plan. No database access.
 *
 * Rules (approved 2026-12-07):
 *  - Card identity = (game, card ID), independent of the pack. A card whose Pack cell changes is an
 *    UPDATE (field "pack") that keeps the card — and its Seen/Asked records.
 *  - Cards not in the file are left unchanged (never deleted).
 *  - A blank cell never clears or changes an existing value (only filled cells are compared/applied).
 *  - The same card ID twice in a workbook (any pack, any sheet) is ambiguous → every copy is an error.
 *  - Rows with errors make the whole plan NOT ready; the apply step refuses unready plans.
 *  - "Western Armenian" pack names are normalized to the internal "Armenian" naming.
 *  - A photo pack (Meme, no language) is never enabled while it has no photos.
 *  - Photos / Rejected photos / Photo ideas / Credits & legend sheets are skipped and counted.
 */

/** Saved Arabic translation of an English card (only filled fields). */
export interface TranslationData {
  text?: string;
  safetyQuips?: string[];
  answer?: string;
  leftEnd?: string;
  rightEnd?: string;
  clue?: string;
}
const TRANSLATION_FIELDS = ['text', 'safetyQuips', 'answer', 'leftEnd', 'rightEnd', 'clue'] as const;

export interface CardData {
  text?: string;
  safetyQuips?: string[];
  answer?: string;
  leftEnd?: string;
  rightEnd?: string;
  clue?: string;
  targetPercent?: number;
  tone?: string;
  fillTiming?: string;
  /** CAH black: checked against the blank count (derived and stored by the schema). */
  pick?: number;
  translationAr?: TranslationData;
  enabled?: boolean;
}

export interface ExistingPack {
  name: string;
  game: GameKey;
  kind: 'cards' | 'photos';
  language: Language | null;
  style: string;
  credit: string | null;
  license: string | null;
  enabled: boolean;
}

export interface ExistingCard {
  packName: string;
  cardId: string;
  cardType: string;
  data: CardData;
}

/** Existing packs (ALL games, so name clashes are found) and the cards of THIS game. */
export interface ExistingContent {
  packs: ExistingPack[];
  cards: ExistingCard[];
}

export type RowStatus = 'new' | 'updated' | 'unchanged' | 'error';

export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface PackPreviewRow {
  sheet: string;
  row: number;
  /** Normalized pack name (identity). */
  name: string;
  /** Name as written in the workbook, when normalization changed it. */
  sourceName?: string;
  status: RowStatus;
  changes: FieldChange[];
  issues: string[];
  /** Resulting pack values when applied (absent for errors). */
  result?: ExistingPack;
}

export interface CardPreviewRow {
  sheet: string;
  row: number;
  cardId: string;
  /** Normalized pack name. */
  pack: string;
  cardType: string;
  status: RowStatus;
  changes: FieldChange[];
  issues: string[];
  /** Filled cells from the row (what would be written). */
  data: CardData;
  /** Created date from the file (ISO) — used only when the card is NEW; existing dates are kept. */
  createdAt?: string;
}

export interface SheetSummary {
  new: number;
  updated: number;
  unchanged: number;
  errors: number;
}

export interface ImportPreview {
  game: GameKey;
  packs: PackPreviewRow[];
  cards: CardPreviewRow[];
  summary: {
    packs: SheetSummary;
    sheets: Record<string, SheetSummary>;
    totals: SheetSummary;
    /** Existing cards of this game that the file does not mention (left unchanged). */
    untouchedExisting: number;
  };
  /** Non-playable sheets that were skipped (row counts, header excluded). */
  skippedSheets: { sheet: string; rows: number }[];
  /** Columns present in card sheets that are deliberately not stored (e.g. Genre). */
  ignoredColumns: { sheet: string; columns: string[] }[];
  /** Pack names normalized to the internal naming (e.g. Western Armenian → Armenian). */
  renamedPacks: { from: string; to: string }[];
  warnings: string[];
  /** No error rows at all — the only state the apply step accepts. */
  ready: boolean;
}

// ---------------------------------------------------------------------------- cell helpers

function pick(values: Record<string, CellValue>, aliases: readonly string[]): CellValue {
  for (const alias of aliases) {
    const value = values[alias];
    if (value !== undefined && value !== null && !(typeof value === 'string' && value === '')) return value;
  }
  return null;
}

function asText(value: CellValue): string | undefined {
  if (value === null) return undefined;
  const text = String(value).trim();
  return text === '' ? undefined : text;
}

function parseBoolean(value: CellValue): boolean | undefined | 'invalid' {
  if (value === null) return undefined;
  if (typeof value === 'boolean') return value;
  const text = String(value).trim().toLowerCase();
  if (['on', 'yes', 'y', 'true', '1', '✓', '✔'].includes(text)) return true;
  if (['off', 'no', 'n', 'false', '0', '✗', '✘'].includes(text)) return false;
  return text === '' ? undefined : 'invalid';
}

function parsePercent(value: CellValue): number | undefined | 'invalid' | 'fraction' {
  if (value === null) return undefined;
  const text = String(value).trim().replace(/%$/, '');
  if (text === '') return undefined;
  const num = Number(text);
  if (!Number.isFinite(num)) return 'invalid';
  // Excel percent-formatted cells arrive as fractions (0.35). Don't guess: ask for 35.
  if (typeof value === 'number' && num > 0 && num < 1) return 'fraction';
  return num;
}

function parseDate(value: CellValue): string | undefined | 'invalid' {
  if (value === null) return undefined;
  const text = String(value).trim();
  if (text === '') return undefined;
  const time = Date.parse(text);
  return Number.isNaN(time) ? 'invalid' : new Date(time).toISOString();
}

function splitQuips(value: string | undefined): string[] {
  return value ? value.split(MULTI_VALUE_SEPARATOR).filter(Boolean) : [];
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

const emptySummary = (): SheetSummary => ({ new: 0, updated: 0, unchanged: 0, errors: 0 });

function tally(summary: SheetSummary, status: RowStatus): void {
  if (status === 'error') summary.errors += 1;
  else summary[status] += 1;
}

const KNOWN_CARD_HEADERS = new Set<string>([...Object.values(CARD_COLUMNS).flat()]);

// ---------------------------------------------------------------------------- packs

function previewPacks(
  game: GameKey,
  sheet: RawSheet | undefined,
  existing: ExistingPack[],
  photoCounts: Map<string, number>,
  warnings: string[],
): PackPreviewRow[] {
  if (!sheet) return [];
  const byName = new Map(existing.map((p) => [p.name, p]));
  const rows: PackPreviewRow[] = sheet.rows.map((row) => previewPackRow(game, sheet.name, row, byName, photoCounts, warnings));

  const seen = new Map<string, number>();
  for (const row of rows) if (row.name) seen.set(row.name, (seen.get(row.name) ?? 0) + 1);
  for (const row of rows) {
    if (row.name && (seen.get(row.name) ?? 0) > 1) {
      row.issues.push(`Pack "${row.name}" appears more than once in the Packs sheet`);
      row.status = 'error';
      row.changes = [];
      delete row.result;
    }
  }
  return rows;
}

function previewPackRow(
  game: GameKey,
  sheetName: string,
  row: RawRow,
  byName: Map<string, ExistingPack>,
  photoCounts: Map<string, number>,
  warnings: string[],
): PackPreviewRow {
  const v = row.values;
  const rawName = asText(pick(v, PACK_COLUMNS.name)) ?? '';
  const name = normalizePackName(rawName);
  const issues: string[] = [];
  const existing = byName.get(name);
  const gameCell = asText(pick(v, PACK_COLUMNS.game));
  if (gameCell !== undefined && gameFromName(gameCell) !== game) issues.push(`Game "${gameCell}" does not match this ${game} workbook`);

  const languageCell = asText(pick(v, PACK_COLUMNS.language));
  let language: Language | null | undefined;
  if (languageCell !== undefined) {
    const key = languageCell.toLowerCase();
    if (['none', '-', '—'].includes(key)) language = null;
    else {
      language = LANGUAGE_ALIASES[key];
      if (!language) issues.push(`Unknown language "${languageCell}"`);
    }
  }
  const kindCell = asText(pick(v, PACK_COLUMNS.kind))?.toLowerCase();
  let kind: ExistingPack['kind'] | null | undefined =
    kindCell === undefined ? undefined : kindCell.startsWith('photo') ? 'photos' : kindCell.startsWith('card') ? 'cards' : null;
  if (kind === null) issues.push(`Unknown pack kind "${kindCell}"`);
  // Meme photo packs have no language (design.md): a Meme pack without a language is a photo pack.
  if (kind === undefined && !existing && game === 'meme' && (language === undefined || language === null)) kind = 'photos';
  const style = asText(pick(v, PACK_COLUMNS.style));
  const credit = asText(pick(v, PACK_COLUMNS.credit));
  const license = asText(pick(v, PACK_COLUMNS.license));
  const enabled = parseBoolean(pick(v, PACK_COLUMNS.enabled));
  if (enabled === 'invalid') issues.push('Enabled must be true/false, on/off or yes/no');

  if (!name) issues.push('Pack name is missing');
  if (existing && existing.game !== game) issues.push(`Pack "${name}" already belongs to ${existing.game}`);

  const result: ExistingPack = {
    name,
    game,
    kind: (kind ?? existing?.kind ?? 'cards') as ExistingPack['kind'],
    language: language !== undefined ? language : (existing?.language ?? null),
    style: style ?? existing?.style ?? '',
    credit: credit ?? existing?.credit ?? null,
    license: license ?? existing?.license ?? null,
    enabled: typeof enabled === 'boolean' ? enabled : (existing?.enabled ?? true),
  };
  if (!result.style) issues.push('Style is missing');
  if (game === 'hues') issues.push('Hues and Cues has no content packs');
  if (result.kind === 'photos' && game !== 'meme') issues.push('Only What Do You Meme has photo packs');
  if (result.kind === 'photos' && result.language) issues.push('Photo packs have no language');
  if (result.kind === 'cards' && !result.language) issues.push('Card packs need a language');
  // Never silently enable an empty photo pack (approved 2026-12-07).
  if (result.kind === 'photos' && result.enabled && (photoCounts.get(name) ?? 0) === 0) {
    result.enabled = false;
    warnings.push(`Photo pack "${name}" has no photos — ${existing ? 'kept' : 'created'} DISABLED (the workbook says enabled)`);
  }

  const base = { sheet: sheetName, row: row.rowNumber, name, ...(rawName !== name ? { sourceName: rawName } : {}) };
  if (issues.length) return { ...base, status: 'error', changes: [], issues };

  const changes: FieldChange[] = [];
  if (existing) {
    for (const field of ['kind', 'language', 'style', 'credit', 'license', 'enabled'] as const) {
      // Blank cells keep existing values: only compare what the row (or a rule) actually set.
      if (!sameValue(existing[field], result[field])) changes.push({ field, from: existing[field], to: result[field] });
    }
  }
  const status: RowStatus = !existing ? 'new' : changes.length ? 'updated' : 'unchanged';
  return { ...base, status, changes, issues, result };
}

// ---------------------------------------------------------------------------- cards

function rowToCard(row: RawRow, issues: string[]): { cardId: string; pack: string; rawPack: string; data: CardData; createdAt?: string; cardTypeCell?: string } {
  const v = row.values;
  const data: CardData = {};
  const text = asText(pick(v, CARD_COLUMNS.text));
  if (text !== undefined) data.text = text;
  for (const field of ['answer', 'leftEnd', 'rightEnd', 'clue'] as const) {
    const value = asText(pick(v, CARD_COLUMNS[field]));
    if (value !== undefined) data[field] = value;
  }
  const tone = asText(pick(v, CARD_COLUMNS.tone));
  if (tone !== undefined) data.tone = tone.toLowerCase();

  const fill = asText(pick(v, CARD_COLUMNS.fillTiming));
  if (fill !== undefined) {
    const mapped = FILL_TIMING_ALIASES[fill.toLowerCase()];
    if (mapped) data.fillTiming = mapped;
    else issues.push(`Fill timing "${fill}" must be "When dealt" or "At reveal"`);
  }

  const quips = [...splitQuips(asText(pick(v, CARD_COLUMNS.safetyQuips)))];
  for (const field of ['safetyQuip1', 'safetyQuip2', 'safetyQuip3'] as const) {
    const quip = asText(pick(v, CARD_COLUMNS[field]));
    if (quip) quips.push(quip);
  }
  if (quips.length) data.safetyQuips = quips;

  const pickCell = pick(v, CARD_COLUMNS.pick);
  if (pickCell !== null) {
    const n = Number(String(pickCell).trim());
    if (!Number.isInteger(n)) issues.push(`Pick "${String(pickCell)}" is not a whole number`);
    else data.pick = n;
  }

  const target = parsePercent(pick(v, CARD_COLUMNS.targetPercent));
  if (target === 'invalid') issues.push('Target % is not a number');
  else if (target === 'fraction') issues.push('Target % looks like a fraction (e.g. 0.35) — write it as 35');
  else if (target !== undefined) data.targetPercent = target;

  const enabled = parseBoolean(pick(v, CARD_COLUMNS.enabled));
  if (enabled === 'invalid') issues.push('Enabled must be true/false, on/off or yes/no');
  else if (enabled !== undefined) data.enabled = enabled;

  const translation: TranslationData = {};
  const arText = asText(pick(v, CARD_COLUMNS.arabicText));
  if (arText !== undefined) translation.text = arText;
  const arQuips = splitQuips(asText(pick(v, CARD_COLUMNS.arabicSafetyQuips)));
  const perQuip = [CARD_COLUMNS.arabicSafetyQuip1, CARD_COLUMNS.arabicSafetyQuip2, CARD_COLUMNS.arabicSafetyQuip3].map((c) => asText(pick(v, c)));
  const lastPer = perQuip.reduce((last, q, i) => (q !== undefined ? i : last), -1);
  if (lastPer >= 0) {
    // Per-quip Arabic columns (approved 2026-12-08): position N translates Safety Quip N.
    const ordered = perQuip.slice(0, lastPer + 1);
    ordered.forEach((q, i) => {
      if (q === undefined) issues.push(`Arabic Safety Quip ${i + 2} is given without Arabic Safety Quip ${i + 1}`);
      else if (!quips[i]) issues.push(`Arabic Safety Quip ${i + 1} has no matching Safety Quip ${i + 1}`);
    });
    if (arQuips.length && JSON.stringify(arQuips) !== JSON.stringify(ordered)) issues.push('Conflicting Arabic Safety Quips: the combined column and the per-quip columns differ');
    if (ordered.every((q) => q !== undefined)) translation.safetyQuips = ordered as string[];
  } else if (arQuips.length) translation.safetyQuips = arQuips;
  for (const [field, column] of [
    ['answer', CARD_COLUMNS.arabicAnswer],
    ['leftEnd', CARD_COLUMNS.arabicLeftEnd],
    ['rightEnd', CARD_COLUMNS.arabicRightEnd],
    ['clue', CARD_COLUMNS.arabicClue],
  ] as const) {
    const value = asText(pick(v, column));
    if (value !== undefined) translation[field] = value;
  }
  if (Object.keys(translation).length) data.translationAr = translation;

  const created = parseDate(pick(v, CARD_COLUMNS.createdDate));
  if (created === 'invalid') issues.push('Created date is not a valid date');

  const rawPack = asText(pick(v, CARD_COLUMNS.pack)) ?? '';
  return {
    cardId: (asText(pick(v, CARD_COLUMNS.cardId)) ?? '').toUpperCase(),
    pack: normalizePackName(rawPack),
    rawPack,
    data,
    ...(asText(pick(v, CARD_COLUMNS.cardType)) !== undefined ? { cardTypeCell: asText(pick(v, CARD_COLUMNS.cardType)) } : {}),
    ...(created && created !== 'invalid' ? { createdAt: created } : {}),
  };
}

/** Plain card fields compared for updates (translations are compared per sub-field). */
const COMPARED_FIELDS = ['text', 'safetyQuips', 'answer', 'leftEnd', 'rightEnd', 'clue', 'targetPercent', 'tone', 'fillTiming', 'enabled'] as const;

function toFieldsInput(data: CardData): CardFieldsInput {
  return {
    text: data.text,
    safetyQuips: data.safetyQuips,
    answer: data.answer,
    leftEnd: data.leftEnd,
    rightEnd: data.rightEnd,
    clue: data.clue,
    targetPercent: data.targetPercent,
    tone: data.tone,
    fillTiming: data.fillTiming,
    pick: data.pick,
  };
}

function hasTranslation(t: TranslationData | undefined): boolean {
  return !!t && TRANSLATION_FIELDS.some((f) => t[f] !== undefined && !(Array.isArray(t[f]) && (t[f] as string[]).length === 0));
}

// ---------------------------------------------------------------------------- main

export function computeImportPreview(game: GameKey, workbook: RawWorkbook, existing: ExistingContent): ImportPreview {
  if (!isGameKey(game)) throw new Error(`Unknown game "${String(game)}"`);
  const warnings: string[] = [];
  const cardSheets = CARD_SHEETS[game];

  const gameCards = existing.cards;
  const photoCounts = new Map<string, number>();
  for (const c of gameCards) if (c.cardType === 'photo') photoCounts.set(c.packName, (photoCounts.get(c.packName) ?? 0) + 1);

  const packsSheet = workbook.sheets.find((s) => PACKS_SHEET.includes(normalizeHeader(s.name)));
  const packRows = previewPacks(game, packsSheet, existing.packs, photoCounts, warnings);

  // Packs available to cards: existing packs of this game + valid packs from the file.
  const packs = new Map<string, ExistingPack>();
  for (const p of existing.packs) if (p.game === game) packs.set(p.name, p);
  for (const row of packRows) if (row.result) packs.set(row.name, row.result);
  const otherGamePacks = new Set(existing.packs.filter((p) => p.game !== game).map((p) => p.name));
  const invalidFilePacks = new Set(packRows.filter((r) => r.status === 'error').map((r) => r.name));

  const existingCards = new Map(gameCards.map((c) => [c.cardId, c]));
  const cardRows: CardPreviewRow[] = [];
  const skippedSheets: ImportPreview['skippedSheets'] = [];
  const ignoredColumns: ImportPreview['ignoredColumns'] = [];
  const renamed = new Map<string, string>();
  for (const row of packRows) if (row.sourceName) renamed.set(row.sourceName, row.name);
  let recognizedCardSheets = 0;

  for (const sheet of workbook.sheets) {
    const key = normalizeHeader(sheet.name);
    if (PACKS_SHEET.includes(key)) continue;
    if (SKIPPED_SHEETS.includes(key)) {
      skippedSheets.push({ sheet: sheet.name, rows: sheet.rows.length });
      continue;
    }
    const cardType = cardSheets[key];
    if (!cardType) {
      warnings.push(`Sheet "${sheet.name}" is not a ${game} card sheet — ignored`);
      continue;
    }
    recognizedCardSheets += 1;
    if (!sheet.headers.some((h) => (CARD_COLUMNS.cardId as readonly string[]).includes(h))) {
      warnings.push(`Sheet "${sheet.name}" has no Card ID column`);
    }
    const ignored = sheet.headers.filter((h) => h && IGNORED_CARD_COLUMNS.includes(h));
    if (ignored.length) ignoredColumns.push({ sheet: sheet.name, columns: ignored });
    const unknown = sheet.headers.filter((h) => h && !KNOWN_CARD_HEADERS.has(h) && !IGNORED_CARD_COLUMNS.includes(h));
    if (unknown.length) warnings.push(`Sheet "${sheet.name}": unknown column(s) ${unknown.map((h) => `"${h}"`).join(', ')} — not imported`);
    const usedFields = new Set<CardField>(fieldsOf(game, cardType));

    for (const row of sheet.rows) {
      const issues: string[] = [];
      const { cardId, pack, rawPack, data, createdAt, cardTypeCell } = rowToCard(row, issues);
      if (cardTypeCell !== undefined && normalizeCardType(cardTypeCell) !== normalizeCardType(cardType)) issues.push(`Card type "${cardTypeCell}" does not match the sheet "${sheet.name}" (${cardType})`);
      if (rawPack && rawPack !== pack) renamed.set(rawPack, pack);
      if (!cardId) issues.push('Card ID is missing');
      else if (!CARD_ID_PATTERN.test(cardId)) issues.push(`Card ID "${cardId}" must look like EG-B001`);
      const packInfo = packs.get(pack);
      if (!pack) issues.push('Pack is missing');
      else if (!packInfo) {
        issues.push(
          otherGamePacks.has(pack) ? `Pack "${pack}" belongs to another game` : invalidFilePacks.has(pack) ? `Pack "${pack}" has errors in the Packs sheet` : `Unknown pack "${pack}"`,
        );
      } else if (packInfo.kind === 'photos') issues.push(`Pack "${pack}" is a photo pack`);

      const before = existingCards.get(cardId);
      if (before && before.cardType !== cardType) {
        issues.push(`Card ${cardId} is a ${before.cardType} card; it cannot become ${cardType}`);
      }

      // Validate the card as it would look after applying this row (blank cells keep old values).
      const merged: CardData = { ...(before?.data ?? {}), ...data };
      const mergedTranslation: TranslationData = { ...(before?.data.translationAr ?? {}), ...(data.translationAr ?? {}) };
      for (const issue of validateCardFields(game, cardType, toFieldsInput(merged))) issues.push(`${issue.field}: ${issue.message}`);
      for (const field of TRANSLATION_FIELDS) {
        if (data.translationAr?.[field] !== undefined && !usedFields.has(field)) issues.push(`Arabic ${field}: ${game} ${cardType} cards have no ${field}`);
      }
      if (packInfo && packInfo.language !== 'en' && hasTranslation(mergedTranslation)) {
        issues.push('Arabic translations are only for English cards');
      }

      const changes: FieldChange[] = [];
      if (before && !issues.length) {
        if (before.packName !== pack) changes.push({ field: 'pack', from: before.packName, to: pack });
        for (const field of COMPARED_FIELDS) {
          if (data[field] === undefined) continue;
          if (!sameValue(before.data[field], data[field])) changes.push({ field, from: before.data[field], to: data[field] });
        }
        for (const field of TRANSLATION_FIELDS) {
          const to = data.translationAr?.[field];
          if (to === undefined) continue;
          const from = before.data.translationAr?.[field];
          if (!sameValue(from, to)) changes.push({ field: `translationAr.${field}`, from, to });
        }
      }
      const status: RowStatus = issues.length ? 'error' : !before ? 'new' : changes.length ? 'updated' : 'unchanged';
      cardRows.push({ sheet: sheet.name, row: row.rowNumber, cardId, pack, cardType, status, changes, issues, data, ...(createdAt ? { createdAt } : {}) });
    }
  }

  // Ambiguous duplicates: the same card ID more than once in the workbook (any pack, any sheet).
  const counts = new Map<string, number>();
  for (const row of cardRows) if (row.cardId) counts.set(row.cardId, (counts.get(row.cardId) ?? 0) + 1);
  for (const row of cardRows) {
    if ((counts.get(row.cardId) ?? 0) > 1) {
      row.issues.push(`Card ID ${row.cardId} appears more than once in this workbook — fix the file`);
      row.status = 'error';
      row.changes = [];
    }
  }

  if (recognizedCardSheets === 0) warnings.push(`No ${game} card sheets found — is this the right file?`);
  if (!packsSheet) warnings.push('No "Packs" sheet — cards can only use packs that already exist');

  const mentioned = new Set(cardRows.map((r) => r.cardId));
  const untouchedExisting = gameCards.filter((c) => !mentioned.has(c.cardId)).length;

  const sheets: Record<string, SheetSummary> = {};
  const totals = emptySummary();
  for (const row of cardRows) {
    tally((sheets[row.sheet] ??= emptySummary()), row.status);
    tally(totals, row.status);
  }
  const packSummary = emptySummary();
  for (const row of packRows) tally(packSummary, row.status);

  return {
    game,
    packs: packRows,
    cards: cardRows,
    summary: { packs: packSummary, sheets, totals, untouchedExisting },
    skippedSheets,
    ignoredColumns,
    renamedPacks: [...renamed].map(([from, to]) => ({ from, to })),
    warnings,
    ready: packSummary.errors === 0 && totals.errors === 0,
  };
}

/**
 * Applies a preview to an in-memory copy of the content (no database). Used to prove that
 * importing the same file twice changes nothing the second time (idempotence).
 */
export function applyPreviewInMemory(existing: ExistingContent, preview: ImportPreview): ExistingContent {
  const packs = new Map(existing.packs.map((p) => [p.name, { ...p }]));
  for (const row of preview.packs) if (row.result && row.status !== 'error') packs.set(row.name, { ...row.result });

  const cards = new Map(existing.cards.map((c) => [c.cardId, { ...c, data: { ...c.data } }]));
  for (const row of preview.cards) {
    if (row.status === 'error' || row.status === 'unchanged') continue;
    const current = cards.get(row.cardId);
    const { translationAr, pick: _pick, ...rest } = row.data;
    void _pick;
    const data: CardData = { ...(current?.data ?? { enabled: true }), ...rest };
    if (translationAr) data.translationAr = { ...(current?.data.translationAr ?? {}), ...translationAr };
    cards.set(row.cardId, { packName: row.pack, cardId: row.cardId, cardType: row.cardType, data });
  }
  return { packs: [...packs.values()], cards: [...cards.values()] };
}
