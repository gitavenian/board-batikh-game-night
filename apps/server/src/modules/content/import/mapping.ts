import { GAME_DISPLAY_NAMES, GAME_KEYS, type GameKey } from '@board-batikh/shared';

/**
 * Workbook mapping — confirmed 2026-12-07 against the real Board-Batikh-CAH/EAY/Herd/Meme.xlsx files.
 * One workbook per game: "Packs" · one sheet per card type · "Credits & legend" (Meme also "Photos",
 * "Rejected photos", "Photo ideas"). Header matching is case/whitespace-insensitive; aliases accepted.
 * Quiplash / Sounds Fishy / Wavelength sheet names follow the same pattern (no workbook yet).
 */

export const PACKS_SHEET = ['packs'];

/** Sheets that are never playable content: skipped and counted in the preview. */
export const SKIPPED_SHEETS = [
  'credits & legend',
  'credits and legend',
  'credits',
  'legend',
  'photos',
  'rejected photos',
  'photo ideas',
];

/** Card sheets per game (normalized sheet name → card type). */
export const CARD_SHEETS: Record<GameKey, Record<string, string>> = {
  cah: { 'black cards': 'black', 'white cards': 'white' },
  meme: { captions: 'caption' },
  quiplash: { prompts: 'prompt' },
  herd: { questions: 'question' },
  fishy: { questions: 'question' },
  wavelength: { spectrums: 'spectrum', 'warm-up cards': 'warmup', 'warmup cards': 'warmup' },
  eay: { questions: 'question', 'help topics': 'helpTopic' },
  hues: {},
};

/** Field → accepted column headers (normalized). */
export const CARD_COLUMNS = {
  cardId: ['card id', 'id'],
  pack: ['pack', 'pack name'],
  text: ['text', 'card', 'card text', 'question', 'prompt', 'caption', 'topic', 'help topic'],
  tone: ['tone', 'tone mark'],
  fillTiming: ['fill timing', 'fill'],
  pick: ['pick'],
  createdDate: ['created date', 'created'],
  safetyQuips: ['safety quips'],
  safetyQuip1: ['safety quip 1'],
  safetyQuip2: ['safety quip 2'],
  safetyQuip3: ['safety quip 3'],
  answer: ['answer', 'real answer'],
  leftEnd: ['left end', 'left'],
  rightEnd: ['right end', 'right'],
  clue: ['clue'],
  targetPercent: ['target %', 'target', 'target position', 'target position (%)', 'target percent'],
  enabled: ['on', 'on/off', 'enabled'],
  // Saved Arabic translations of English cards (design.md "Arabic translation"); blank = pending.
  arabicText: ['arabic translation', 'arabic', 'translation (arabic)', 'arabic question'],
  /** Combined column ("|"-separated) — kept for compatibility. */
  arabicSafetyQuips: ['arabic safety quips'],
  /** Per-quip columns (approved 2026-12-08); must agree with the combined column when both are filled. */
  arabicSafetyQuip1: ['safety quip 1 arabic', 'arabic safety quip 1'],
  arabicSafetyQuip2: ['safety quip 2 arabic', 'arabic safety quip 2'],
  arabicSafetyQuip3: ['safety quip 3 arabic', 'arabic safety quip 3'],
  /** Optional; validated against the sheet's card type (approved 2026-12-08). */
  cardType: ['card type'],
  arabicAnswer: ['arabic answer'],
  arabicLeftEnd: ['arabic left end'],
  arabicRightEnd: ['arabic right end'],
  arabicClue: ['arabic clue'],
} as const;

/** Columns that are deliberately NOT stored (editorial metadata) — listed in the preview, no warning. */
export const IGNORED_CARD_COLUMNS = ['genre', 'editorial genre'];

/** "Black card" / "Prompt" / "Help topic" / "Warm-up card" → comparable with the sheet's card type. */
export function normalizeCardType(value: string): string {
  return value.toLowerCase().replace(/[\s_-]+/g, '').replace(/cards?$/, '');
}

export const PACK_COLUMNS = {
  name: ['pack', 'name', 'pack name'],
  language: ['language'],
  style: ['style'],
  kind: ['kind', 'type'],
  credit: ['credit', 'credits'],
  /** Optional; must name this workbook's game (e.g. "Sounds Fishy" or "fishy"). */
  game: ['game'],
  license: ['license', 'licence'],
  enabled: ['on', 'on/off', 'enabled'],
} as const;

export const LANGUAGE_ALIASES: Record<string, 'en' | 'ar' | 'hy'> = {
  en: 'en',
  english: 'en',
  ar: 'ar',
  arabic: 'ar',
  hy: 'hy',
  armenian: 'hy',
  'western armenian': 'hy',
};

/** Fill timing values (design.md `{player}` templates: when dealt = default, or at reveal). */
export const FILL_TIMING_ALIASES: Record<string, 'dealt' | 'reveal'> = {
  dealt: 'dealt',
  'when dealt': 'dealt',
  reveal: 'reveal',
  'at reveal': 'reveal',
  'when revealed': 'reveal',
};

/** Multi-value cells (Safety Quips) are split on "|" or new lines. */
export const MULTI_VALUE_SEPARATOR = /\s*(?:\||\r?\n)\s*/;

/**
 * Internal pack naming uses "Armenian" (approved 2026-12-07): "CAH - Western Armenian - All tones"
 * → "CAH - Armenian - All tones". Only the language segment of the pack NAME changes; card text and
 * classical orthography are never touched. Applied to the Packs sheet and to every card's Pack cell.
 */
export function normalizePackName(name: string): string {
  const parts = name.split(' - ');
  if (parts.length >= 3 && parts[1]!.trim().toLowerCase() === 'western armenian') {
    parts[1] = 'Armenian';
    return parts.join(' - ');
  }
  return name;
}

/** A Packs-sheet "Game" cell ("Sounds Fishy", "fishy") → game key, or null when unrecognized. */
export function gameFromName(value: string): GameKey | null {
  const v = value.trim().toLowerCase();
  return GAME_KEYS.find((k) => k === v || GAME_DISPLAY_NAMES[k].toLowerCase() === v) ?? null;
}
