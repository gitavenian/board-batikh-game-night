import type { GameKey } from '@board-batikh/shared';
import { templatedFieldsOf } from '../content/card-rules';
import { parseTemplate } from '../content/templates';
import type { ArabicFields, CardFields } from './types';

/**
 * Which saved Arabic translations may be shown (approved 2026-12-08, decision 7):
 * saved automatic ("auto") AND manually edited ("edited") translations are usable when they are
 * complete and valid. Missing, "pending", incomplete or invalid translations stay unavailable
 * (no 🌐 version for that card) — never partially shown.
 */
const TEXT_FIELDS = ['text', 'answer', 'leftEnd', 'rightEnd', 'clue'] as const;

export interface StoredTranslation {
  text?: string | null;
  safetyQuips?: string[] | null;
  answer?: string | null;
  leftEnd?: string | null;
  rightEnd?: string | null;
  clue?: string | null;
  status?: string | null;
}

const filled = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const sameSlots = (a: string, b: string) => JSON.stringify(parseTemplate(a).slots) === JSON.stringify(parseTemplate(b).slots);

export function usableArabicTranslation(game: GameKey, cardType: string, original: CardFields, stored: StoredTranslation | null | undefined): ArabicFields | null {
  if (!stored || (stored.status !== 'auto' && stored.status !== 'edited')) return null;
  const templated = new Set<string>(templatedFieldsOf(game, cardType));
  const out: ArabicFields = {};
  for (const field of TEXT_FIELDS) {
    const source = original[field];
    if (!filled(source)) continue;
    const ar = stored[field];
    if (!filled(ar)) return null; // incomplete → unavailable
    const parsed = parseTemplate(ar);
    if (parsed.issues.length) return null;
    if (templated.has(field) ? !sameSlots(source, ar) : parsed.slots.length > 0) return null;
    out[field] = ar;
  }
  if (original.safetyQuips?.length) {
    const quips = stored.safetyQuips ?? [];
    if (quips.length !== original.safetyQuips.length || !quips.every(filled)) return null;
    if (quips.some((q) => parseTemplate(q).issues.length || parseTemplate(q).slots.length)) return null;
    out.safetyQuips = [...quips];
  }
  return Object.keys(out).length ? out : null;
}
