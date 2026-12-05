import { CAH_TONES, CARD_TYPES, type GameKey } from '@board-batikh/shared';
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
}

const RULES: Record<string, TypeRule> = {
  'cah:black': { required: ['text'], templated: ['text'] },
  'cah:white': { required: ['text'], handCard: true, templated: ['text'] },
  'meme:caption': { required: ['text'], handCard: true, templated: ['text'] },
  'meme:photo': { required: ['photo'], templated: [] },
  'quiplash:prompt': { required: ['text', 'safetyQuips'], templated: ['text'] },
  'herd:question': { required: ['text'], templated: ['text'] },
  'fishy:question': { required: ['text', 'answer'], templated: [] },
  'wavelength:spectrum': { required: ['leftEnd', 'rightEnd'], templated: ['leftEnd', 'rightEnd'] },
  'wavelength:warmup': { required: ['leftEnd', 'rightEnd', 'clue', 'targetPercent'], templated: [] },
  'eay:question': { required: ['text'], templated: ['text'] },
  'eay:helpTopic': { required: ['text'], templated: [] },
};

const ALL_FIELDS: CardField[] = ['text', 'safetyQuips', 'answer', 'leftEnd', 'rightEnd', 'clue', 'targetPercent', 'photo'];

export const CARD_ID_PATTERN = /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/;

export function isValidCardType(game: GameKey, cardType: string): boolean {
  return (CARD_TYPES[game] as readonly string[]).includes(cardType);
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

  // Game-specific checks
  if (game === 'cah') {
    if (isBlank(card.tone)) issues.push({ field: 'tone', message: 'CAH cards need a tone mark' });
    else if (!(CAH_TONES as readonly string[]).includes(card.tone!)) {
      issues.push({ field: 'tone', message: `tone must be one of ${CAH_TONES.join(', ')}` });
    }
  } else if (!isBlank(card.tone)) {
    issues.push({ field: 'tone', message: 'Tone marks are only defined for CAH cards' });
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
    if (typeof t !== 'number' || Number.isNaN(t) || t < 0 || t > 100) {
      issues.push({ field: 'targetPercent', message: 'targetPercent must be between 0 and 100' });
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
