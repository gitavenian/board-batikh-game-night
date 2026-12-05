import { isGameKey, type GameKey, type Language } from '@board-batikh/shared';
import { CARD_ID_PATTERN, validateCardFields, type CardFieldsInput } from '../card-rules';
import {
  CARD_COLUMNS,
  CARD_SHEETS,
  IGNORED_SHEETS,
  LANGUAGE_ALIASES,
  MULTI_VALUE_SEPARATOR,
  PACK_COLUMNS,
  PACKS_SHEET,
} from './mapping';
import { normalizeHeader, type CellValue, type RawRow, type RawSheet, type RawWorkbook } from './workbook-reader';

/**
 * Excel import preview (ux-ui.md /admin "What will change": new / updated / unchanged / errors,
 * matched by card ID). Pure: takes the parsed workbook + existing data, returns a plan.
 *
 * Non-destructive rules implemented here:
 *  - Cards are matched by (pack name, card ID). Cards not in the file are left unchanged.
 *  - A blank optional cell never clears an existing value (only filled cells are compared/applied).
 *  - Duplicate (pack, card ID) rows inside the file are ambiguous → every such row is an error.
 *  - Rows with errors are skipped; nothing is deleted. There is no apply-to-database yet.
 */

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
  translationAr?: string;
  enabled?: boolean;
}

export interface ExistingPack {
  name: string;
  game: GameKey;
  kind: 'cards' | 'photos';
  language: Language | null;
  style: string;
  credit: string | null;
  enabled: boolean;
}

export interface ExistingCard {
  packName: string;
  cardId: string;
  cardType: string;
  data: CardData;
}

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
  name: string;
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
  pack: string;
  cardType: string;
  status: RowStatus;
  changes: FieldChange[];
  issues: string[];
  /** Filled cells from the row (what would be written). */
  data: CardData;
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
  warnings: string[];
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

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

const emptySummary = (): SheetSummary => ({ new: 0, updated: 0, unchanged: 0, errors: 0 });

function tally(summary: SheetSummary, status: RowStatus): void {
  if (status === 'error') summary.errors += 1;
  else summary[status] += 1;
}

// ---------------------------------------------------------------------------- packs

function previewPacks(game: GameKey, sheet: RawSheet | undefined, existing: ExistingPack[]): PackPreviewRow[] {
  if (!sheet) return [];
  const byName = new Map(existing.map((p) => [p.name, p]));
  const seen = new Map<string, number>();
  const rows: PackPreviewRow[] = sheet.rows.map((row) => previewPackRow(game, sheet.name, row, byName));

  for (const row of rows) if (row.name) seen.set(row.name, (seen.get(row.name) ?? 0) + 1);
  for (const row of rows) {
    if (row.name && (seen.get(row.name) ?? 0) > 1) {
      row.issues.push(`Pack "${row.name}" appears more than once in the Packs sheet`);
      row.status = 'error';
      delete row.result;
    }
  }
  return rows;
}

function previewPackRow(game: GameKey, sheetName: string, row: RawRow, byName: Map<string, ExistingPack>): PackPreviewRow {
  const v = row.values;
  const name = asText(pick(v, PACK_COLUMNS.name)) ?? '';
  const issues: string[] = [];
  const existing = byName.get(name);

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
  const kind = kindCell === undefined ? undefined : kindCell.startsWith('photo') ? 'photos' : kindCell.startsWith('card') ? 'cards' : null;
  if (kind === null) issues.push(`Unknown pack kind "${kindCell}"`);
  const style = asText(pick(v, PACK_COLUMNS.style));
  const credit = asText(pick(v, PACK_COLUMNS.credit));
  const enabled = parseBoolean(pick(v, PACK_COLUMNS.enabled));
  if (enabled === 'invalid') issues.push('On/off must be on/off, yes/no or true/false');

  if (!name) issues.push('Pack name is missing');
  if (existing && existing.game !== game) issues.push(`Pack "${name}" already belongs to ${existing.game}`);

  const result: ExistingPack = {
    name,
    game,
    kind: (kind ?? existing?.kind ?? 'cards') as ExistingPack['kind'],
    language: language !== undefined ? language : (existing?.language ?? null),
    style: style ?? existing?.style ?? '',
    credit: credit ?? existing?.credit ?? null,
    enabled: typeof enabled === 'boolean' ? enabled : (existing?.enabled ?? true),
  };
  if (!result.style) issues.push('Style is missing');
  if (game === 'hues') issues.push('Hues and Cues has no content packs');
  if (result.kind === 'photos' && game !== 'meme') issues.push('Only What Do You Meme has photo packs');
  if (result.kind === 'photos' && result.language) issues.push('Photo packs have no language');
  if (result.kind === 'cards' && !result.language) issues.push('Card packs need a language');

  if (issues.length) return { sheet: sheetName, row: row.rowNumber, name, status: 'error', changes: [], issues };

  const changes: FieldChange[] = [];
  if (existing) {
    for (const field of ['kind', 'language', 'style', 'credit', 'enabled'] as const) {
      if (!sameValue(existing[field], result[field])) changes.push({ field, from: existing[field], to: result[field] });
    }
  }
  const status: RowStatus = !existing ? 'new' : changes.length ? 'updated' : 'unchanged';
  return { sheet: sheetName, row: row.rowNumber, name, status, changes, issues, result };
}

// ---------------------------------------------------------------------------- cards

function rowToCardData(row: RawRow, issues: string[]): { cardId: string; pack: string; data: CardData } {
  const v = row.values;
  const data: CardData = {};
  const text = asText(pick(v, CARD_COLUMNS.text));
  if (text !== undefined) data.text = text;
  for (const field of ['answer', 'leftEnd', 'rightEnd', 'clue', 'tone', 'fillTiming'] as const) {
    const value = asText(pick(v, CARD_COLUMNS[field]));
    if (value !== undefined) data[field] = field === 'tone' || field === 'fillTiming' ? value.toLowerCase() : value;
  }
  const arabic = asText(pick(v, CARD_COLUMNS.arabic));
  if (arabic !== undefined) data.translationAr = arabic;

  const quips: string[] = [];
  const combined = asText(pick(v, CARD_COLUMNS.safetyQuips));
  if (combined) quips.push(...combined.split(MULTI_VALUE_SEPARATOR).filter(Boolean));
  for (const field of ['safetyQuip1', 'safetyQuip2', 'safetyQuip3'] as const) {
    const quip = asText(pick(v, CARD_COLUMNS[field]));
    if (quip) quips.push(quip);
  }
  if (quips.length) data.safetyQuips = quips;

  const target = parsePercent(pick(v, CARD_COLUMNS.targetPercent));
  if (target === 'invalid') issues.push('Target % is not a number');
  else if (target === 'fraction') issues.push('Target % looks like a fraction (e.g. 0.35) — write it as 35');
  else if (target !== undefined) data.targetPercent = target;

  const enabled = parseBoolean(pick(v, CARD_COLUMNS.enabled));
  if (enabled === 'invalid') issues.push('On/off must be on/off, yes/no or true/false');
  else if (enabled !== undefined) data.enabled = enabled;

  return {
    cardId: asText(pick(v, CARD_COLUMNS.cardId)) ?? '',
    pack: asText(pick(v, CARD_COLUMNS.pack)) ?? '',
    data,
  };
}

const COMPARED_FIELDS: (keyof CardData)[] = [
  'text',
  'safetyQuips',
  'answer',
  'leftEnd',
  'rightEnd',
  'clue',
  'targetPercent',
  'tone',
  'fillTiming',
  'translationAr',
  'enabled',
];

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
  };
}

// ---------------------------------------------------------------------------- main

export function computeImportPreview(game: GameKey, workbook: RawWorkbook, existing: ExistingContent): ImportPreview {
  if (!isGameKey(game)) throw new Error(`Unknown game "${String(game)}"`);
  const warnings: string[] = [];
  const cardSheets = CARD_SHEETS[game];

  const packsSheet = workbook.sheets.find((s) => PACKS_SHEET.includes(normalizeHeader(s.name)));
  // All packs (any game) so a name already used by another game is reported.
  const packRows = previewPacks(game, packsSheet, existing.packs);

  // Packs available to cards: existing packs of this game + valid packs from the file.
  const packs = new Map<string, ExistingPack>();
  for (const p of existing.packs) if (p.game === game) packs.set(p.name, p);
  for (const row of packRows) if (row.result) packs.set(row.name, row.result);
  const otherGamePacks = new Set(existing.packs.filter((p) => p.game !== game).map((p) => p.name));

  const existingCards = new Map(existing.cards.map((c) => [`${c.packName}\u0000${c.cardId}`, c]));
  const cardRows: CardPreviewRow[] = [];
  let recognizedCardSheets = 0;

  for (const sheet of workbook.sheets) {
    const key = normalizeHeader(sheet.name);
    if (PACKS_SHEET.includes(key) || IGNORED_SHEETS.includes(key)) continue;
    const cardType = cardSheets[key];
    if (!cardType) {
      warnings.push(`Sheet "${sheet.name}" is not a ${game} card sheet — ignored`);
      continue;
    }
    recognizedCardSheets += 1;
    if (!sheet.headers.some((h) => (CARD_COLUMNS.cardId as readonly string[]).includes(h))) {
      warnings.push(`Sheet "${sheet.name}" has no Card ID column`);
    }

    for (const row of sheet.rows) {
      const issues: string[] = [];
      const { cardId, pack, data } = rowToCardData(row, issues);
      if (!cardId) issues.push('Card ID is missing');
      else if (!CARD_ID_PATTERN.test(cardId)) issues.push(`Card ID "${cardId}" must look like EG-B001`);
      const packInfo = packs.get(pack);
      if (!pack) issues.push('Pack is missing');
      else if (!packInfo) {
        issues.push(otherGamePacks.has(pack) ? `Pack "${pack}" belongs to another game` : `Unknown pack "${pack}"`);
      } else {
        if (packInfo.kind === 'photos') issues.push(`Pack "${pack}" is a photo pack`);
        if (data.translationAr !== undefined && packInfo.language !== 'en') {
          issues.push('Arabic translations are only for English cards');
        }
      }

      const before = existingCards.get(`${pack}\u0000${cardId}`);
      if (before && before.cardType !== cardType) {
        issues.push(`Card ${cardId} is a ${before.cardType} card; it cannot become ${cardType}`);
      }
      // Validate the card as it would look after applying this row (blank cells keep old values).
      const merged: CardData = { ...(before?.data ?? {}), ...data };
      for (const issue of validateCardFields(game, cardType, toFieldsInput(merged))) {
        issues.push(`${issue.field}: ${issue.message}`);
      }

      const changes: FieldChange[] = [];
      if (before && !issues.length) {
        for (const field of COMPARED_FIELDS) {
          if (data[field] === undefined) continue;
          if (!sameValue(before.data[field], data[field])) changes.push({ field, from: before.data[field], to: data[field] });
        }
      }
      const status: RowStatus = issues.length ? 'error' : !before ? 'new' : changes.length ? 'updated' : 'unchanged';
      cardRows.push({ sheet: sheet.name, row: row.rowNumber, cardId, pack, cardType, status, changes, issues, data });
    }
  }

  // Ambiguous duplicates: the same (pack, card ID) more than once in the file.
  const counts = new Map<string, number>();
  for (const row of cardRows) if (row.cardId && row.pack) counts.set(`${row.pack}\u0000${row.cardId}`, (counts.get(`${row.pack}\u0000${row.cardId}`) ?? 0) + 1);
  for (const row of cardRows) {
    if ((counts.get(`${row.pack}\u0000${row.cardId}`) ?? 0) > 1) {
      row.issues.push(`Card ID ${row.cardId} appears more than once in pack "${row.pack}" — fix the file`);
      row.status = 'error';
      row.changes = [];
    }
  }

  if (recognizedCardSheets === 0) warnings.push(`No ${game} card sheets found — is this the right file?`);
  if (!packsSheet) warnings.push('No "Packs" sheet — cards can only use packs that already exist');

  const mentioned = new Set(cardRows.map((r) => `${r.pack}\u0000${r.cardId}`));
  const untouchedExisting = existing.cards.filter(
    (c) => packs.has(c.packName) && packs.get(c.packName)!.game === game && !mentioned.has(`${c.packName}\u0000${c.cardId}`),
  ).length;

  const sheets: Record<string, SheetSummary> = {};
  const totals = emptySummary();
  for (const row of cardRows) {
    tally((sheets[row.sheet] ??= emptySummary()), row.status);
    tally(totals, row.status);
  }
  const packSummary = emptySummary();
  for (const row of packRows) tally(packSummary, row.status);

  return { game, packs: packRows, cards: cardRows, summary: { packs: packSummary, sheets, totals, untouchedExisting }, warnings };
}

/**
 * Applies a preview to an in-memory copy of the content (no database). Used to prove that
 * importing the same file twice changes nothing the second time (idempotence).
 */
export function applyPreviewInMemory(existing: ExistingContent, preview: ImportPreview): ExistingContent {
  const packs = new Map(existing.packs.map((p) => [p.name, { ...p }]));
  for (const row of preview.packs) if (row.result && row.status !== 'error') packs.set(row.name, { ...row.result });

  const cards = new Map(existing.cards.map((c) => [`${c.packName}\u0000${c.cardId}`, { ...c, data: { ...c.data } }]));
  for (const row of preview.cards) {
    if (row.status === 'error' || row.status === 'unchanged') continue;
    const key = `${row.pack}\u0000${row.cardId}`;
    const current = cards.get(key);
    const data: CardData = { ...(current?.data ?? { enabled: true }), ...row.data };
    cards.set(key, { packName: row.pack, cardId: row.cardId, cardType: row.cardType, data });
  }
  return { packs: [...packs.values()], cards: [...cards.values()] };
}
