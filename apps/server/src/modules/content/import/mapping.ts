import type { GameKey } from '@board-batikh/shared';

/**
 * ⚠️ PROVISIONAL workbook mapping.
 * Documented: one workbook per game, sheets "Packs" · one sheet per card type · "Credits & legend"
 * (Meme also "Photo ideas"); columns = card ID + the card fields + pack (design.md, PROJECT_HANDOFF.md).
 * Exact sheet/column names below are NOT confirmed — verify against the real
 * Board-Batikh-<Game>.xlsx files before any real import (IMPLEMENTATION_START.md §4).
 * Header matching is case/whitespace-insensitive; several aliases are accepted.
 */

export const PACKS_SHEET = ['packs'];
export const IGNORED_SHEETS = ['credits & legend', 'credits and legend', 'credits', 'legend', 'photo ideas'];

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
  safetyQuips: ['safety quips'],
  safetyQuip1: ['safety quip 1'],
  safetyQuip2: ['safety quip 2'],
  safetyQuip3: ['safety quip 3'],
  answer: ['answer', 'real answer'],
  leftEnd: ['left end', 'left'],
  rightEnd: ['right end', 'right'],
  clue: ['clue'],
  targetPercent: ['target %', 'target', 'target position', 'target position (%)', 'target percent'],
  arabic: ['arabic', 'arabic translation', 'translation (arabic)'],
  enabled: ['on', 'on/off', 'enabled'],
} as const;

export const PACK_COLUMNS = {
  name: ['pack', 'name', 'pack name'],
  language: ['language'],
  style: ['style'],
  kind: ['kind', 'type'],
  credit: ['credit', 'credit / licence', 'licence', 'license'],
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

/** Multi-value cells (Safety Quips) are split on "|" or new lines. */
export const MULTI_VALUE_SEPARATOR = /\s*(?:\||\r?\n)\s*/;
