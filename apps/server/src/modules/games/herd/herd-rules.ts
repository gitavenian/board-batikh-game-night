/**
 * Herd Mentality — pure rules (decisions.md §8; owner answers 2026-12-09). No I/O.
 *
 * Matching (decisions.md §8 "Matching sensitivity"): capitals, punctuation, extra spaces and simple
 * plurals are ignored; Arabic أ/إ/آ→ا, ة→ه and diacritics are normalised; Armenian capitals and
 * punctuation are ignored. Typos and synonyms are NEVER merged automatically — the admin player merges
 * them in the merge check (owner 2026-12-09: every round, no automatic flags).
 */

const ARABIC_DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g;

function singular(word: string): string {
  if (!/^[a-z]+$/.test(word) || word.length <= 3) return word;
  if (/(s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us') && !word.endsWith('is')) return word.slice(0, -1);
  return word;
}

/** Grouping key for an answer (the original text is always kept for display). */
export function normalizeAnswer(raw: string): string {
  let s = raw.normalize('NFKC').toLocaleLowerCase();
  s = s.replace(ARABIC_DIACRITICS, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');
  s = s.replace(/[\p{P}\p{S}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return s
    .split(' ')
    .map(singular)
    .join(' ');
}

export interface AnswerEntry {
  playerId: string;
  text: string;
}

export interface AnswerGroup {
  id: string;
  /** Original answers in this group (display), most common first. */
  answers: string[];
  members: string[];
}

/** Automatic grouping by normalised key (stable ids g1, g2… in first-appearance order). */
export function groupAnswers(entries: readonly AnswerEntry[]): AnswerGroup[] {
  const byKey = new Map<string, AnswerGroup>();
  for (const e of entries) {
    const key = normalizeAnswer(e.text);
    if (!key) continue;
    let g = byKey.get(key);
    if (!g) {
      g = { id: `g${byKey.size + 1}`, answers: [], members: [] };
      byKey.set(key, g);
    }
    g.members.push(e.playerId);
    if (!g.answers.includes(e.text.trim())) g.answers.push(e.text.trim());
  }
  return [...byKey.values()];
}

export type ScoringMode = 'classic' | 'ranked';

export interface RoundResult {
  /** Groups smallest → largest (reveal order). */
  groups: (AnswerGroup & { points: number; herd: boolean })[];
  awards: Record<string, number>;
  /** Player alone with a unique answer when exactly one is alone (else null). */
  aloneOne: string | null;
}

/**
 * Classic: unique biggest group (size ≥ 2) → +1 each; tie for biggest or all different → nobody.
 * Ranked: tie for biggest → nobody at all; unique biggest (≥ 2) → +2 each; unique second-biggest
 * (≥ 2) → +1 each; groups tied at a size get nothing; groups of 1 never score.
 */
export function scoreRound(groups: readonly AnswerGroup[], mode: ScoringMode): RoundResult {
  const sizes = groups.map((g) => g.members.length);
  const awards: Record<string, number> = {};
  const points = new Map<string, number>();
  const sizeCount = (n: number) => sizes.filter((s) => s === n).length;
  const distinct = [...new Set(sizes)].sort((a, b) => b - a);
  const top = distinct[0] ?? 0;
  let herdGroup: string | null = null;
  if (top >= 2 && sizeCount(top) === 1) {
    const g = groups.find((x) => x.members.length === top)!;
    herdGroup = g.id;
    points.set(g.id, mode === 'ranked' ? 2 : 1);
    if (mode === 'ranked') {
      const second = distinct[1] ?? 0;
      if (second >= 2 && sizeCount(second) === 1) points.set(groups.find((x) => x.members.length === second)!.id, 1);
    }
  }
  for (const g of groups) for (const m of g.members) if (points.get(g.id)) awards[m] = points.get(g.id)!;
  const alone = groups.filter((g) => g.members.length === 1);
  return {
    groups: [...groups].sort((a, b) => a.members.length - b.members.length || a.id.localeCompare(b.id, 'en', { numeric: true })).map((g) => ({ ...g, points: points.get(g.id) ?? 0, herd: g.id === herdGroup })),
    awards,
    aloneOne: alone.length === 1 ? alone[0]!.members[0]! : null,
  };
}

/**
 * Winner (decisions.md §8 + owner 2026-12-09): reach the target WITHOUT the pink cow. If several
 * eligible players are at/over the target, the single highest score wins; a tie for the highest
 * plays on (another round) until one of them is ahead.
 */
export function herdWinner(scores: Readonly<Record<string, number>>, target: number, cowHolder: string | null, pinkCow: boolean): string | null {
  const eligible = Object.entries(scores).filter(([id, s]) => s >= target && !(pinkCow && id === cowHolder));
  if (!eligible.length) return null;
  const best = Math.max(...eligible.map(([, s]) => s));
  const top = eligible.filter(([, s]) => s === best);
  return top.length === 1 ? top[0]![0] : null;
}

/**
 * HM-UI-10 (owner 2026-12-16, wording only — no rule change): the eligible players (score ≥ target, not holding the
 * pink cow) tied for the lead, when two or more are — the case where the game simply continues. Empty otherwise.
 */
export function herdTiedLeaders(scores: Readonly<Record<string, number>>, target: number, cowHolder: string | null, pinkCow: boolean): string[] {
  const eligible = Object.entries(scores).filter(([id, s]) => s >= target && !(pinkCow && id === cowHolder));
  if (eligible.length < 2) return [];
  const best = Math.max(...eligible.map(([, s]) => s));
  const top = eligible.filter(([, s]) => s === best).map(([id]) => id);
  return top.length > 1 ? top : [];
}
