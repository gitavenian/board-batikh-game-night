import { TONES, type GameKey, type Language, type Tone } from '@board-batikh/shared';

/**
 * Pack, language, enabled status and approved tone filters (design.md "Packs", "CAH pack choice in
 * settings"; decisions.md §3 + Quiplash final content).
 *
 * Tone filtering exists ONLY where a spec approves it:
 *  - CAH: the mixed-tone Arabic and Armenian packs ("All tones") show Family/General/Dark/Personal
 *    checkboxes (all ticked by default). English packs (incl. Classic) are all-or-nothing.
 *  - Quiplash: the mixed-tone Arabic pack.
 * Every other game/pack: no tone filter (tone marks stay data only). Nothing else is invented.
 */
export function toneFilterAllowed(game: GameKey, packLanguage: Language | null): boolean {
  if (game === 'cah') return packLanguage === 'ar' || packLanguage === 'hy';
  if (game === 'quiplash') return packLanguage === 'ar';
  return false;
}

export interface PackInfo {
  id: string;
  game: GameKey;
  kind: 'cards' | 'photos';
  language: Language | null;
  enabled: boolean;
  /** Pack style (e.g. General / Personal) — used only to keep personal photos out of public examples. */
  style?: string | null;
}

/** One selected pack in a game's settings; `tones` only where a tone filter is allowed (omitted = all). */
export interface PackSelection {
  pack: string;
  tones?: Tone[];
}

export type SelectionIssue = 'noPacks' | 'unknownPack' | 'wrongGame' | 'packDisabled' | 'duplicatePack' | 'toneFilterNotAllowed' | 'noTones' | 'unknownTone';

/** Validates the setup's pack choice. Issues are for the setup person's phone (no content details). */
export function validatePackSelection(game: GameKey, packs: readonly PackInfo[], selection: readonly PackSelection[]): SelectionIssue[] {
  const issues = new Set<SelectionIssue>();
  if (!selection.length) issues.add('noPacks');
  const byId = new Map(packs.map((p) => [p.id, p]));
  const seen = new Set<string>();
  for (const s of selection) {
    if (seen.has(s.pack)) issues.add('duplicatePack');
    seen.add(s.pack);
    const pack = byId.get(s.pack);
    if (!pack) {
      issues.add('unknownPack');
      continue;
    }
    if (pack.game !== game) issues.add('wrongGame');
    if (!pack.enabled) issues.add('packDisabled');
    if (s.tones !== undefined) {
      if (!toneFilterAllowed(game, pack.language)) issues.add('toneFilterNotAllowed');
      else if (!s.tones.length) issues.add('noTones');
      else if (s.tones.some((t) => !(TONES as readonly string[]).includes(t))) issues.add('unknownTone');
    }
  }
  return [...issues];
}

export interface CardForEligibility {
  pack: string;
  game: GameKey;
  enabled: boolean;
  tone: Tone | null;
}

/** True when the card is playable under the (validated) selection. */
export function cardEligible(card: CardForEligibility, game: GameKey, packs: ReadonlyMap<string, PackInfo>, selection: ReadonlyMap<string, PackSelection>): boolean {
  if (card.game !== game || !card.enabled) return false;
  const pack = packs.get(card.pack);
  const chosen = selection.get(card.pack);
  if (!pack || !chosen || !pack.enabled || pack.game !== game) return false;
  if (chosen.tones && toneFilterAllowed(game, pack.language)) return card.tone !== null && chosen.tones.includes(card.tone);
  return true;
}
