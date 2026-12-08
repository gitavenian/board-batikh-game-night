import { CARD_TYPES, TONES, type GameKey, type Tone } from '@board-batikh/shared';
import { countBlanks, parseTemplate } from './templates';

/**
 * Field rules per card type (design.md "Card fields per game" + Dataset structure).
 * Pure and shared by the Mongoose schema and the Excel import validator.
 */

export type CardField = 'text' | 'safetyQuips' | 'answer' | 'leftEnd' | 'rightEnd' | 'clue' | 'targetPercent' | 'photo';

export interface CardFieldsInput {
  text?: string | null;
  safetyQuips?: string[] | null;
  answer?: string | null;
  leftEnd?: string | null;
  rightEnd?: string | null;
  clue?: string | null;
  targetPercent?: number | null;
  photo?: unknown;
  tone?: string | null;
  fillTiming?: string | null;
  pick?: number | null;
}

export interface CardIssue {
  field: string;
  message: string;
}

interface TypeRule {
  required: CardField[];
  optional?: CardField[];
  /** Hand cards can set "fill at reveal". */
  handCard?: boolean;
  /** Which text fields may contain {player} templates. */
  templated: CardField[];
  /** Tone mark REQUIRED from this set (approved 2026-12-07). Absent = the card type has no tone. */
  tones?: readonly Tone[];
}

/** EAY questions use three tones (content-eay.md). */
const EAY_TONES: readonly Tone[] = ['family', 'general', 'dark'];

const RULES: Record<string, TypeRule> = {
  'cah:black': { required: ['text'], templated: ['text'], tones: TONES },
  'cah:white': { required: ['text'], handCard: true, templated: ['text'], tones: TONES },
  'meme:caption': { required: ['text'], handCard: true, templated: ['text'], tones: TONES },
  'meme:photo': { required: ['photo'], templated: [] },
  'quiplash:prompt': { required: ['text', 'safetyQuips'], templated: ['text'], tones: TONES },
  'herd:question': { required: ['text'], templated: ['text'], tones: TONES },
  'fishy:question': { required: ['text', 'answer'], templated: [] },
  'wavelength:spectrum': { required: ['leftEnd', 'rightEnd'], templated: ['leftEnd', 'rightEnd'] },
  'wavelength:warmup': { required: ['leftEnd', 'rightEnd', 'clue', 'targetPercent'], templated: [] },
  'eay:question': { required: ['text'], templated: ['text'], tones: EAY_TONES },
  'eay:helpTopic': { required: ['text'], templated: [] },
};

const ALL_FIELDS: CardField[] = ['text', 'safetyQuips', 'answer', 'leftEnd', 'rightEnd', 'clue', 'targetPercent', 'photo'];

export const CARD_ID_PATTERN = /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/;

export function isValidCardType(game: GameKey, cardType: string): boolean {
  return (CARD_TYPES[game] as readonly string[]).includes(cardType);
}

/** The content fields a card type uses (required + optional). Empty for unknown types. */
export function fieldsOf(game: GameKey, cardType: string): CardField[] {
  const rule = RULES[`${game}:${cardType}`];
  return rule ? [...rule.required, ...(rule.optional ?? [])] : [];
}

/** Fields of a card type that may contain {player} templates. Empty for unknown types. */
export function templatedFieldsOf(game: GameKey, cardType: string): CardField[] {
  return [...(RULES[`${game}:${cardType}`]?.templated ?? [])];
}

/** Tone marks a card type requires, or null when it has no tone. */
export function tonesOf(game: GameKey, cardType: string): readonly Tone[] | null {
  return RULES[`${game}:${cardType}`]?.tones ?? null;
}

function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/** CAH black card Pick = number of blanks; no blank = Pick 1. */
export function cahPickFor(text: string): number {
  return Math.max(1, countBlanks(text));
}

export function validateCardFields(game: GameKey, cardType: string, card: CardFieldsInput): CardIssue[] {
  const issues: CardIssue[] = [];
  if (!isValidCardType(game, cardType)) {
    return [{ field: 'cardType', message: `"${cardType}" is not a card type of ${game}` }];
  }
  const rule = RULES[`${game}:${cardType}`]!;
  const allowed = new Set<CardField>([...rule.required, ...(rule.optional ?? [])]);

  for (const field of rule.required) {
    if (isBlank(card[field])) issues.push({ field, message: `${field} is required` });
  }
  for (const field of ALL_FIELDS) {
    if (!allowed.has(field) && !isBlank(card[field])) {
      issues.push({ field, message: `${field} is not used by ${game} ${cardType} cards` });
    }
  }
  for (const field of rule.templated) {
    const value = card[field];
    if (typeof value === 'string') {
      for (const issue of parseTemplate(value).issues) issues.push({ field, message: issue.message });
    }
  }
  // Fields where templates are not allowed must not contain placeholders.
  for (const field of ['text', 'answer', 'leftEnd', 'rightEnd', 'clue'] as const) {
    if (rule.templated.includes(field)) continue;
    const value = card[field];
    if (typeof value === 'string' && /\{player\d*(:[^}]*)?\}/.test(value)) {
      issues.push({ field, message: `{player} placeholders are not allowed in ${game} ${cardType} ${field}` });
    }
  }

  // Tone marks: required (from the type's set) or not allowed at all.
  if (rule.tones) {
    if (isBlank(card.tone)) issues.push({ field: 'tone', message: `${game} ${cardType} cards need a tone mark (${rule.tones.join(', ')})` });
    else if (!(rule.tones as readonly string[]).includes(card.tone!)) {
      issues.push({ field: 'tone', message: `tone must be one of ${rule.tones.join(', ')} for ${game} ${cardType} cards` });
    }
  } else if (!isBlank(card.tone)) {
    issues.push({ field: 'tone', message: `${game} ${cardType} cards have no tone mark` });
  }

  if (game === 'cah' && cardType === 'black' && typeof card.text === 'string') {
    const blanks = countBlanks(card.text);
    if (blanks > 2) issues.push({ field: 'text', message: `A black card has at most 2 blanks (found ${blanks})` });
    if (card.pick != null && card.pick !== cahPickFor(card.text)) {
      issues.push({ field: 'pick', message: `Pick must equal the number of blanks (${cahPickFor(card.text)})` });
    }
  } else if (card.pick != null) {
    issues.push({ field: 'pick', message: 'Pick is only used by CAH black cards' });
  }

  if (game === 'quiplash' && Array.isArray(card.safetyQuips)) {
    const quips = card.safetyQuips.filter((q) => typeof q === 'string' && q.trim());
    if (quips.length < 1 || quips.length > 3) {
      issues.push({ field: 'safetyQuips', message: 'A prompt needs 1–3 Safety Quips' });
    }
  }

  if (cardType === 'warmup' && card.targetPercent != null) {
    const t = card.targetPercent;
    // Fixed target position: a whole number from 0 to 100 (decided 2026-12-08).
    if (typeof t !== 'number' || !Number.isInteger(t) || t < 0 || t > 100) {
      issues.push({ field: 'targetPercent', message: 'targetPercent must be a whole number between 0 and 100' });
    }
  }

  if (!isBlank(card.fillTiming)) {
    if (!rule.handCard) issues.push({ field: 'fillTiming', message: 'Fill timing only applies to hand cards (CAH white, meme captions)' });
    else if (card.fillTiming !== 'dealt' && card.fillTiming !== 'reveal') {
      issues.push({ field: 'fillTiming', message: 'fillTiming must be "dealt" or "reveal"' });
    }
  }

  return issues;
}
