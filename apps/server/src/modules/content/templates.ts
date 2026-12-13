import type { Language, Pronoun } from '@board-batikh/shared';

/**
 * `{player}` templates (design.md "{player} templates" + "Gendered wording").
 *   {player}, {player2}, {player3}…           → a random player's name (different people per slot)
 *   {player:he-form|she-form}, {player2:his|her} → the form matching that slot's player's he/she
 * Slot 1 is written `{player}`; `{player1}` is not used.
 * Exact syntax finalized here (design.md: "exact syntax finalized in the Code chat").
 */

export type TemplateToken =
  | { kind: 'text'; value: string }
  | { kind: 'name'; slot: number }
  | { kind: 'gender'; slot: number; he: string; she: string };

export interface TemplateIssue {
  code: 'unbalancedBrace' | 'unknownPlaceholder' | 'badSlot' | 'emptyGenderForm';
  message: string;
  index: number;
}

export interface ParsedTemplate {
  tokens: TemplateToken[];
  /** Sorted distinct slots used (1 = {player}). */
  slots: number[];
  issues: TemplateIssue[];
}

const PLACEHOLDER = /^player(\d+)?(?::([^|{}]*)\|([^|{}]*))?$/;

export function parseTemplate(text: string): ParsedTemplate {
  const tokens: TemplateToken[] = [];
  const issues: TemplateIssue[] = [];
  const slots = new Set<number>();
  let buffer = '';
  let i = 0;

  const flush = () => {
    if (buffer) tokens.push({ kind: 'text', value: buffer });
    buffer = '';
  };

  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '}') {
      issues.push({ code: 'unbalancedBrace', message: 'Unexpected "}"', index: i });
      buffer += ch;
      i += 1;
      continue;
    }
    if (ch !== '{') {
      buffer += ch;
      i += 1;
      continue;
    }
    const close = text.indexOf('}', i + 1);
    const nextOpen = text.indexOf('{', i + 1);
    if (close === -1 || (nextOpen !== -1 && nextOpen < close)) {
      issues.push({ code: 'unbalancedBrace', message: 'Missing "}"', index: i });
      buffer += ch;
      i += 1;
      continue;
    }
    const inner = text.slice(i + 1, close);
    const match = PLACEHOLDER.exec(inner);
    if (!match) {
      issues.push({ code: 'unknownPlaceholder', message: `Unknown placeholder "{${inner}}"`, index: i });
      buffer += text.slice(i, close + 1);
      i = close + 1;
      continue;
    }
    const slot = match[1] === undefined ? 1 : Number(match[1]);
    if (match[1] !== undefined && slot < 2) {
      issues.push({ code: 'badSlot', message: `Use {player} for the first player, not "{${inner}}"`, index: i });
    }
    flush();
    if (match[2] !== undefined) {
      const he = match[2];
      const she = match[3] ?? '';
      if (!he.trim() || !she.trim()) {
        issues.push({ code: 'emptyGenderForm', message: `Both forms are needed in "{${inner}}"`, index: i });
      }
      tokens.push({ kind: 'gender', slot, he, she });
    } else {
      tokens.push({ kind: 'name', slot });
    }
    slots.add(slot);
    i = close + 1;
  }
  flush();
  return { tokens, slots: [...slots].sort((a, b) => a - b), issues };
}

export interface TemplatePlayer {
  names: { en: string; ar?: string | null; hy?: string | null };
  pronoun: Pronoun;
}

/** Card language → name in that language, falling back to English. */
export function nameForLanguage(player: TemplatePlayer, language: Language): string {
  if (language === 'ar' && player.names.ar?.trim()) return player.names.ar;
  if (language === 'hy' && player.names.hy?.trim()) return player.names.hy;
  return player.names.en;
}

/**
 * Fills a template. `players[slot]` must exist for every used slot (caller picks distinct random
 * players — the server's job, never the client's). Throws on invalid templates.
 */
export function fillTemplate(text: string, players: Record<number, TemplatePlayer>, language: Language): string {
  const parsed = parseTemplate(text);
  if (parsed.issues.length) throw new Error(`Invalid template: ${parsed.issues.map((i) => i.message).join('; ')}`);
  return parsed.tokens
    .map((token) => {
      if (token.kind === 'text') return token.value;
      const player = players[token.slot];
      if (!player) throw new Error(`No player assigned for slot ${token.slot}`);
      if (token.kind === 'name') return isolateName(nameForLanguage(player, language), language);
      return player.pronoun === 'he' ? token.he : token.she;
    })
    .join('');
}

/**
 * Bidi isolation (2026-12-13): a Latin name inside an Arabic (right-to-left) card is wrapped in the
 * invisible Unicode isolates FSI … PDI, so its letters, digits and the punctuation around it keep their
 * order. Arabic names in Arabic cards, and every name in English / Armenian cards, are unchanged.
 */
const FSI = '⁨';
const PDI = '⁩';
const ARABIC_LETTER = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
export function isolateName(name: string, language: Language): string {
  return language === 'ar' && !ARABIC_LETTER.test(name) ? `${FSI}${name}${PDI}` : name;
}

/** CAH: number of blanks (`___`, three or more underscores) in a black card. */
export function countBlanks(text: string): number {
  return (text.match(/_{3,}/g) ?? []).length;
}
