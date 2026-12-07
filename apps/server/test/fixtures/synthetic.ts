/**
 * SYNTHETIC fixtures only — invented names and card text. Never put real players or real deck
 * content here (CLAUDE.md working rules).
 */
import { GAME_DISPLAY_NAMES, GAME_KEYS, type GameKey, type Pronoun } from '@board-batikh/shared';

export interface SyntheticPlayer {
  names: { en: string; ar?: string; hy?: string };
  color: string;
  pronoun: Pronoun;
  isAdmin?: boolean;
  active?: boolean;
}

export const SYNTHETIC_PLAYERS: SyntheticPlayer[] = [
  { names: { en: 'Tester Alpha', ar: 'مختبر ألف', hy: 'Փորձարկող Ա' }, color: '#E8302E', pronoun: 'he', isAdmin: true },
  { names: { en: 'Tester Bravo', ar: 'مختبرة باء' }, color: '#0F6B47', pronoun: 'she' },
  { names: { en: 'Tester Charlie', hy: 'Փորձարկող Գ' }, color: '#FFC94A', pronoun: 'he' },
  { names: { en: 'Tester Delta' }, color: '#5B8DEF', pronoun: 'she' },
  { names: { en: 'Tester Echo' }, color: '#B7C3EE', pronoun: 'he' },
  { names: { en: 'Tester Foxtrot' }, color: '#DBA148', pronoun: 'she', active: false },
];

export const SYNTHETIC_GAMES = GAME_KEYS.map((key: GameKey) => ({ key, displayName: GAME_DISPLAY_NAMES[key] }));

export interface SyntheticPack {
  game: GameKey;
  kind?: 'cards' | 'photos';
  language: 'en' | 'ar' | 'hy' | null;
  style: string;
  name: string;
  credit?: string;
}

export const SYNTHETIC_PACKS: SyntheticPack[] = [
  { game: 'cah', language: 'en', style: 'Test', name: 'CAH - English - Test' },
  { game: 'herd', language: 'en', style: 'Test', name: 'Herd - English - Test' },
  { game: 'quiplash', language: 'en', style: 'Test', name: 'Quiplash - English - Test' },
  { game: 'fishy', language: 'en', style: 'Test', name: 'Fishy - English - Test' },
  { game: 'wavelength', language: 'en', style: 'Test', name: 'Wavelength - English - Test' },
  { game: 'eay', language: 'en', style: 'Test', name: 'EAY - English - Test' },
  { game: 'meme', language: 'en', style: 'Test', name: 'Meme - English - Test' },
];

/** Synthetic cards keyed by pack name. Text is deliberately generic placeholder content. */
export const SYNTHETIC_CARDS: Record<string, Array<Record<string, unknown>>> = {
  'CAH - English - Test': [
    { cardId: 'XT-B001', cardType: 'black', text: 'Synthetic prompt one: ___.', tone: 'general' },
    { cardId: 'XT-B002', cardType: 'black', text: 'Synthetic ___ meets ___.', tone: 'family' },
    { cardId: 'XT-B003', cardType: 'black', text: 'What does {player} keep in the test drawer?', tone: 'personal' },
    { cardId: 'XT-W001', cardType: 'white', text: 'A synthetic answer', tone: 'general' },
    { cardId: 'XT-W002', cardType: 'white', text: "{player}'s placeholder hobby", tone: 'personal', fillTiming: 'reveal' },
    { cardId: 'XT-W003', cardType: 'white', text: 'Another synthetic answer', tone: 'dark' },
  ],
  'Herd - English - Test': [
    { cardId: 'XH-Q001', cardType: 'question', text: 'Name a synthetic fruit.', tone: 'family' },
    { cardId: 'XH-Q002', cardType: 'question', text: 'What would {player} name a test robot?', tone: 'personal' },
  ],
  'Quiplash - English - Test': [
    { cardId: 'XQ-P001', cardType: 'prompt', text: 'A synthetic slogan for a test product', safetyQuips: ['Test quip A', 'Test quip B'], tone: 'general' },
  ],
  'Fishy - English - Test': [
    { cardId: 'XF-Q001', cardType: 'question', text: 'Synthetic question number one?', answer: 'Synthetic answer one' },
  ],
  'Wavelength - English - Test': [
    { cardId: 'XW-S001', cardType: 'spectrum', leftEnd: 'Test cold', rightEnd: 'Test hot' },
    { cardId: 'XW-U001', cardType: 'warmup', leftEnd: 'Test small', rightEnd: 'Test big', clue: 'test clue', targetPercent: 35 },
  ],
  'EAY - English - Test': [
    { cardId: 'XE-Q001', cardType: 'question', text: "What is {player}'s synthetic favourite colour?", tone: 'general' },
    { cardId: 'XE-H001', cardType: 'helpTopic', text: 'A synthetic topic' },
  ],
  'Meme - English - Test': [
    { cardId: 'XM-C001', cardType: 'caption', text: 'When the synthetic test passes', tone: 'general' },
  ],
};
