import type { GameKey } from '@board-batikh/shared';
import { countBlanks, parseTemplate } from './templates';
import { templatedFieldsOf } from './card-rules';

/**
 * Arabic translation of ENGLISH cards (design.md "Arabic translation"; decisions.md §3 decision 7).
 * One checker shared by the /admin editor, the coverage audit, the translation workbooks and the
 * translation-only import, so every place agrees on what "complete", "missing" and "invalid" mean.
 *
 *  - Which fields need Arabic: every filled English text field of the card (text, answer, leftEnd,
 *    rightEnd, clue) + each Safety Quip. Arabic/Armenian packs are native (no translation); Meme
 *    photos have no text; Hues has no cards.
 *  - Valid: no template syntax problems; templated fields keep EXACTLY the English card's player
 *    slots ({player}, {player2}…; he/she switches may differ in wording); non-templated fields have
 *    no placeholders; CAH black cards keep the same number of ___ blanks (Pick depends on it).
 */
export type TranslationField = 'text' | 'answer' | 'leftEnd' | 'rightEnd' | 'clue' | 'safetyQuip1' | 'safetyQuip2' | 'safetyQuip3';
export const TEXT_TRANSLATION_FIELDS = ['text', 'answer', 'leftEnd', 'rightEnd', 'clue'] as const;

export interface TranslatableCard {
  game: GameKey;
  cardType: string;
  text?: string | null;
  answer?: string | null;
  leftEnd?: string | null;
  rightEnd?: string | null;
  clue?: string | null;
  safetyQuips?: string[] | null;
}

export interface StoredArabic {
  text?: string | null;
  answer?: string | null;
  leftEnd?: string | null;
  rightEnd?: string | null;
  clue?: string | null;
  safetyQuips?: (string | null)[] | null;
  status?: string | null;
}

export type FieldState = 'complete' | 'missing' | 'invalid';
export interface FieldCheck {
  field: TranslationField;
  english: string;
  arabic: string | null;
  state: FieldState;
  problem?: string;
}
export type CardTranslationState = 'complete' | 'none' | 'partial' | 'invalid';

const filled = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const slotsOf = (s: string) => JSON.stringify([...new Set(parseTemplate(s).slots)].sort());

/** English source of each field that needs an Arabic translation (in workbook column order). */
export function translationSources(card: TranslatableCard): { field: TranslationField; english: string }[] {
  const out: { field: TranslationField; english: string }[] = [];
  for (const f of TEXT_TRANSLATION_FIELDS) if (filled(card[f])) out.push({ field: f, english: card[f]! });
  (card.safetyQuips ?? []).forEach((q, i) => {
    if (filled(q) && i < 3) out.push({ field: `safetyQuip${i + 1}` as TranslationField, english: q });
  });
  return out;
}

export function arabicOf(stored: StoredArabic | null | undefined, field: TranslationField): string | null {
  if (!stored) return null;
  const m = /^safetyQuip(\d)$/.exec(field);
  const v = m ? stored.safetyQuips?.[Number(m[1]) - 1] : stored[field as (typeof TEXT_TRANSLATION_FIELDS)[number]];
  return filled(v) ? v.trim() : null;
}

/** Why an Arabic value is not acceptable for this field, or null. */
export function arabicProblem(card: TranslatableCard, field: TranslationField, english: string, arabic: string): string | null {
  const parsed = parseTemplate(arabic);
  if (parsed.issues.length) return `placeholder problem: ${parsed.issues.map((i) => i.code).join(', ')}`;
  const templated = new Set<string>(templatedFieldsOf(card.game, card.cardType));
  if (templated.has(field)) {
    if (slotsOf(arabic) !== slotsOf(english)) return 'players do not match the English card ({player}, {player2}…)';
  } else if (parsed.slots.length) {
    return 'this field must not contain {player} placeholders';
  }
  if (card.game === 'cah' && card.cardType === 'black' && field === 'text' && countBlanks(arabic) !== countBlanks(english)) return `needs ${countBlanks(english)} blank(s) ___ like the English card`;
  return null;
}

export function checkCardTranslation(card: TranslatableCard, stored: StoredArabic | null | undefined): { state: CardTranslationState; fields: FieldCheck[] } {
  const fields: FieldCheck[] = translationSources(card).map(({ field, english }) => {
    const arabic = arabicOf(stored, field);
    if (!arabic) return { field, english, arabic: null, state: 'missing' };
    const problem = arabicProblem(card, field, english, arabic);
    return problem ? { field, english, arabic, state: 'invalid', problem } : { field, english, arabic, state: 'complete' };
  });
  const n = (s: FieldState) => fields.filter((f) => f.state === s).length;
  const state: CardTranslationState = n('invalid') ? 'invalid' : n('missing') === 0 ? 'complete' : n('complete') === 0 ? 'none' : 'partial';
  return { state, fields };
}

/** Field → stored translationAr shape (safety quips as an array in order). */
export function toStoredArabic(values: Partial<Record<TranslationField, string | null>>, quipCount: number): Omit<StoredArabic, 'status'> {
  const out: Omit<StoredArabic, 'status'> = {};
  for (const f of TEXT_TRANSLATION_FIELDS) if (values[f] !== undefined) out[f] = filled(values[f]) ? values[f]!.trim() : null;
  if (quipCount) out.safetyQuips = Array.from({ length: quipCount }, (_, i) => (filled(values[`safetyQuip${i + 1}` as TranslationField]) ? values[`safetyQuip${i + 1}` as TranslationField]!.trim() : null));
  return out;
}
