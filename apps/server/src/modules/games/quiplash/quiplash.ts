import type { Language } from '@board-batikh/shared';
import type { GameContext, GameModule, PhaseInfo, SetupContext } from '../../engine';
import { secondsToTimer, shuffle } from '../../engine';
import { countDrawable, drawCards, markSeen, newDeckState, pickDraw } from '../../selection/deck';
import type { DeckState } from '../../selection/types';
import { detect } from '../cah/cah-rules';
import { withPlayIds } from '../judge/plays';

/**
 * QUIPLASH (decisions.md §6; design.md Topics 5–7; ux-ui.md "Quiplash"; motion.md; content-quiplash.md).
 *
 * No rotating starter (any phone taps Begin; the night's rotation is not advanced — engine/rotation.ts).
 * Regular rounds (default 2): every player gets `perPlayer` prompts (default 2) and every prompt goes to exactly
 * two different players (assigned on the server). Writing (90 s, +30 s, edits, drafts auto-submitted; nothing
 * written → a stored Safety Quip) → one matchup at a time: vote (15 s, no +30 s; the two authors don't vote;
 * missing vote = no vote) → reveal (voters, %, authors, points, QUIPLASH!) → next matchup automatically →
 * animated scoreboard → next round. FINAL ROUND: everyone answers the same prompt, everyone gives `finalVotes`
 * (default 3) stackable votes, never for their own answer; reveal fewest → most. Tie for the most points →
 * tiebreaker: only the tied players answer an extra prompt; tied ≥ half the roster → everyone votes, 2 votes each
 * for 2 different answers (never their own); fewer than half → only the non-tied players vote, 1 vote each; most
 * votes wins; still tied → shared win (no further rounds). All progression after a phase is automatic (no Next).
 *
 * Scoring (decisions.md: "points by % of votes, ×2 in round 2, QUIPLASH! bonus for 100%"). The exact numbers are
 * NOT written in the specs → PROVISIONAL (owner review), matching the approved mockups (43 % → +430,
 * 57 % → +570; "+1000 · +250 bonus"; final 6 / 4 / 3 votes → +1800 / +1200 / +900):
 *   matchup: each author gets round(100 × votes / votes cast) × 10 × round number; QUIPLASH! = every vote cast
 *   went to one answer (≥ 1 vote) → +250 × round number when the bonus is on; no votes cast → nobody scores.
 *   final: 100 × (regular rounds + 1) per vote received. Tiebreaker: no points (decides the winner only).
 *
 * Owner-only Test Night Seen (approved category): every prompt assigned to the designated admin player is marked
 * Seen for its authors; ContentHistoryService persists Quiplash Seen ONLY for the admin player and ONLY in Test
 * Nights. Prompts the admin has seen are never assigned to the admin again (other players may still get them).
 * Secrets never leave the server early: authors, votes, other players' prompts and unused Safety Quips.
 */

export type QuipStage = 'intro' | 'writing' | 'vote' | 'reveal' | 'scoreboard' | 'finalWrite' | 'finalVote' | 'finalReveal' | 'tbWrite' | 'tbVote' | 'tbReveal';

export interface QuipPrompt {
  drawId: string;
  text: string;
  dir: 'ltr' | 'rtl';
  language: Language | null;
  /** Arabic translation of an English prompt (private Translate on phones). */
  textAr: string | null;
  /** Secret: stored Safety Quips (only the author's own one is ever sent, to the author). */
  quips: string[];
}

export interface QuipAnswer {
  /** Random stable id (votes name ids, never positions). */
  id: string;
  author: string;
  text: string;
  dir: 'ltr' | 'rtl';
  safety: boolean;
}

export interface Matchup {
  id: string;
  prompt: QuipPrompt;
  authors: [string, string];
  /** Projector order A / B (random, decided when voting opens). Empty while writing. */
  answers: QuipAnswer[];
  /** voter → answer id. */
  votes: Record<string, string>;
  points: Record<string, number> | null;
  /** Author who got every vote (QUIPLASH!), else null. */
  quiplash: string | null;
  done: boolean;
  skipped: boolean;
}

export interface FinalRound {
  prompt: QuipPrompt;
  answers: QuipAnswer[];
  /** voter → answer id → number of votes. */
  votes: Record<string, Record<string, number>>;
  points: Record<string, number> | null;
}

export interface Tiebreak {
  prompt: QuipPrompt;
  answers: QuipAnswer[];
  /** Big tie (tied ≥ half): everyone votes 2 different answers; small tie: non-tied players vote once. */
  big: boolean;
  votes: Record<string, string[]>;
}

export interface WinningLine {
  kind: 'matchup' | 'final';
  round: number;
  prompt: string;
  promptDir: 'ltr' | 'rtl';
  text: string;
  dir: 'ltr' | 'rtl';
  points: number;
  quiplash: boolean;
  /** votes this answer got (matchup: of the votes cast) */
  votes?: number;
  of?: number;
}

export interface QuiplashState {
  stage: QuipStage;
  /** 1-based regular round; rounds + 1 = final. */
  round: number;
  rounds: number;
  perPlayer: number;
  finalVotes: number;
  bonus: boolean;
  showExample: boolean;
  writeTimer: number | 'noLimit';
  voteTimer: number | 'noLimit';
  resultMs: number;
  players: string[];
  joinOrder: string[];
  deck: DeckState | null;
  exhausted: boolean;
  skips: number;
  matchups: Matchup[];
  mIndex: number;
  /** Scores when the round started (scoreboard animation). */
  roundStart: Record<string, number>;
  final: FinalRound | null;
  tied: string[];
  tb: Tiebreak | null;
  /** Award ids already paid (restart-safe, never twice). */
  completed: string[];
  quiplashes: Record<string, number>;
  wins: Record<string, WinningLine[]>;
  winners: string[] | null;
}

export const QUIPLASH_SETTINGS = {
  // decisions.md §6: 2 rounds + final · 2 prompts per player · 90 s write · 15 s vote · QUIPLASH! bonus.
  // Ranges, final votes, result time and the bonus default are not written → owner-review defaults.
  rounds: { kind: 'int', default: 2, min: 1, max: 3 },
  perPlayer: { kind: 'int', default: 2, min: 1, max: 3 },
  writeSeconds: { kind: 'seconds', default: 90, min: 30, max: 240, allowNoLimit: true },
  voteSeconds: { kind: 'seconds', default: 15, min: 5, max: 60, allowNoLimit: true },
  finalVotes: { kind: 'int', default: 3, min: 1, max: 5 },
  resultSeconds: { kind: 'int', default: 7, min: 4, max: 20 },
  bonus: { kind: 'bool', default: true },
  showExample: { kind: 'bool', default: true },
} as const;

export const QUIP_MAX = 80;
const PROMPT_TYPES = ['prompt'];
const QUIPLASH_BONUS = 250;
const TB_BIG_VOTES = 2;

// ───────────────────────────────────────────────────────────── scoring (provisional numbers, see header)

/** Matchup points: % of the votes cast (rounded) × 10 × round multiplier, + QUIPLASH! bonus. */
export function scoreMatchup(answers: readonly Pick<QuipAnswer, 'id' | 'author'>[], votes: Readonly<Record<string, string>>, multiplier: number, bonusOn: boolean): { points: Record<string, number>; quiplash: string | null; pct: Record<string, number> } {
  const counts: Record<string, number> = Object.fromEntries(answers.map((a) => [a.id, 0]));
  for (const v of Object.values(votes)) if (v in counts) counts[v]! += 1;
  const cast = Object.values(counts).reduce((a, b) => a + b, 0);
  const points: Record<string, number> = {};
  const pct: Record<string, number> = {};
  let quiplash: string | null = null;
  for (const a of answers) {
    const p = cast ? Math.round((100 * counts[a.id]!) / cast) : 0;
    pct[a.id] = p;
    points[a.author] = (points[a.author] ?? 0) + p * 10 * multiplier;
    if (cast > 0 && counts[a.id] === cast) {
      quiplash = a.author;
      if (bonusOn) points[a.author]! += QUIPLASH_BONUS * multiplier;
    }
  }
  return { points, quiplash, pct };
}

/** Final round: 100 × (regular rounds + 1) per vote received. */
export function scoreFinal(answers: readonly Pick<QuipAnswer, 'id' | 'author'>[], votes: Readonly<Record<string, Record<string, number>>>, rounds: number): { points: Record<string, number>; counts: Record<string, number> } {
  const counts: Record<string, number> = Object.fromEntries(answers.map((a) => [a.id, 0]));
  for (const per of Object.values(votes)) for (const [id, n] of Object.entries(per)) if (id in counts) counts[id]! += n;
  const points: Record<string, number> = {};
  for (const a of answers) points[a.author] = (points[a.author] ?? 0) + counts[a.id]! * 100 * (rounds + 1);
  return { points, counts };
}

export function topScorers(players: readonly string[], scores: Readonly<Record<string, number>>): string[] {
  if (!players.length) return [];
  const best = Math.max(...players.map((p) => scores[p] ?? 0));
  return players.filter((p) => (scores[p] ?? 0) === best);
}

// ───────────────────────────────────────────────────────────── assignment

/**
 * Pairs for one regular round: every player appears `perPlayer` times; each pair has two DIFFERENT players;
 * duplicate pairs are avoided whenever possible. An odd total gives one random player one extra prompt
 * (owner-review default). Random, server-side.
 */
export function assignPairs(players: readonly string[], perPlayer: number, rng: GameContext['rng']): [string, string][] {
  if (players.length < 2) return [];
  const slots: string[] = [];
  for (const p of players) for (let i = 0; i < perPlayer; i += 1) slots.push(p);
  if (slots.length % 2) slots.push(players[Math.floor(rng.next() * players.length)]!);
  for (const allowRepeats of [false, true]) {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const pool = shuffle([...slots], rng);
      const pairs: [string, string][] = [];
      const seen = new Set<string>();
      let ok = true;
      while (pool.length) {
        const a = pool.shift()!;
        const i = pool.findIndex((b) => b !== a && (allowRepeats || !seen.has([a, b].sort().join('|'))));
        if (i < 0) {
          ok = false;
          break;
        }
        const b = pool.splice(i, 1)[0]!;
        seen.add([a, b].sort().join('|'));
        pairs.push([a, b]);
      }
      if (ok) return pairs;
    }
  }
  return [];
}

// ───────────────────────────────────────────────────────────── helpers

function clean(t: string): string {
  return t.replace(/\s+/g, ' ').trim();
}

function textOk(v: unknown): v is string {
  return typeof v === 'string' && clean(v).length >= 1 && clean(v).length <= QUIP_MAX;
}

function onlyPlayers(points: Record<string, number>, players: readonly string[]): Record<string, number> {
  return Object.fromEntries(Object.entries(points).filter(([p, v]) => players.includes(p) && v !== 0));
}

function ids(ctx: GameContext, n: number): string[] {
  return withPlayIds(Array.from({ length: n }, () => ({})), ctx.rng).map((x) => x.id);
}

/** Draws one prompt that none of `authors` has seen (strict; only the admin can have Quiplash Seen). */
function drawPrompt(deck: DeckState, authors: readonly string[], ctx: GameContext): { deck: DeckState; prompt: QuipPrompt } | null {
  if (!ctx.content) return null;
  const r = drawCards(ctx.content, deck, { cardTypes: PROMPT_TYPES, count: 1, unseenBy: [...authors] }, ctx.rng);
  if (!r.ok) return null;
  const rec = r.draws[0]!;
  const shown = pickDraw(ctx.content, r.state, rec.drawId) ?? r.state;
  const seen = markSeen(shown, rec.drawId, authors) ?? shown;
  const prompt: QuipPrompt = {
    drawId: rec.drawId,
    text: rec.display.text ?? '',
    dir: rec.display.dir,
    language: rec.display.language,
    textAr: rec.display.translationAr?.text ?? null,
    quips: [...(rec.secrets.safetyQuips ?? [])],
  };
  return { deck: seen, prompt };
}

/** The Safety Quip for an author (author 0 → quip 1, author 1 → quip 2 — so the two never read the same). */
function quipFor(prompt: QuipPrompt, authorIndex: number): string {
  if (!prompt.quips.length) return '…';
  return prompt.quips[authorIndex % prompt.quips.length]!;
}

function multiplier(round: number): number {
  return round; // round 1 ×1, round 2 ×2 (decisions.md), round 3 ×3 (provisional)
}

function startRound(s: QuiplashState, round: number, ctx: GameContext): QuiplashState {
  const pairs = assignPairs(s.players, s.perPlayer, ctx.rng);
  let deck = s.deck ?? newDeckState();
  const matchups: Matchup[] = [];
  const mids = ids(ctx, pairs.length);
  for (const [i, pair] of pairs.entries()) {
    const d = drawPrompt(deck, pair, ctx);
    if (!d) return { ...s, stage: 'writing', round, matchups: [], mIndex: 0, exhausted: true, deck };
    deck = d.deck;
    matchups.push({ id: mids[i]!, prompt: d.prompt, authors: pair, answers: [], votes: {}, points: null, quiplash: null, done: false, skipped: false });
  }
  return { ...s, stage: 'writing', round, matchups, mIndex: 0, deck, exhausted: false, roundStart: { ...(ctx.scores ?? {}) } };
}

function voters(s: QuiplashState, m: Matchup): string[] {
  return s.players.filter((p) => !m.authors.includes(p));
}

/** Opens the vote for matchup `index` (or the next one with voters), else the scoreboard. */
function openMatchup(s: QuiplashState, index: number, ctx: GameContext): { state: QuiplashState; awards: Record<string, number> } {
  if (index >= s.matchups.length) return { state: { ...s, stage: 'scoreboard', mIndex: s.matchups.length }, awards: {} };
  const m = s.matchups[index]!;
  if (!voters(s, m).length) return revealMatchup({ ...s, mIndex: index, stage: 'vote' }, ctx); // nobody can vote → straight to the reveal
  return { state: { ...s, stage: 'vote', mIndex: index }, awards: {} };
}

function revealMatchup(s: QuiplashState, _ctx: GameContext): { state: QuiplashState; awards: Record<string, number> } {
  const m = s.matchups[s.mIndex]!;
  const award = `r${s.round}.${m.id}`;
  if (s.completed.includes(award)) return { state: { ...s, stage: 'reveal' }, awards: {} };
  const legal = Object.fromEntries(Object.entries(m.votes).filter(([v, a]) => !m.authors.includes(v) && m.answers.some((x) => x.id === a)));
  const { points, quiplash } = scoreMatchup(m.answers, legal, multiplier(s.round), s.bonus);
  const awards = onlyPlayers(points, s.players);
  const matchups = s.matchups.map((x, i) => (i === s.mIndex ? { ...x, votes: legal, points, quiplash, done: true } : x));
  const quiplashes = quiplash ? { ...s.quiplashes, [quiplash]: (s.quiplashes[quiplash] ?? 0) + 1 } : s.quiplashes;
  // winning answer of the matchup (more votes; a tie wins for both) → that player's winning lines
  const counts = m.answers.map((a) => Object.values(legal).filter((v) => v === a.id).length);
  const top = Math.max(...counts);
  const wins = { ...s.wins };
  if (top > 0)
    m.answers.forEach((a, i) => {
      if (counts[i] === top) wins[a.author] = [...(wins[a.author] ?? []), { kind: 'matchup', round: s.round, prompt: m.prompt.text, promptDir: m.prompt.dir, text: a.text, dir: a.dir, points: points[a.author] ?? 0, quiplash: quiplash === a.author, votes: counts[i] ?? 0, of: Object.keys(legal).length }];
    });
  return { state: { ...s, stage: 'reveal', matchups, quiplashes, wins, completed: [...s.completed, award] }, awards };
}

function afterScoreboard(s: QuiplashState, ctx: GameContext): QuiplashState {
  if (s.round < s.rounds) return startRound({ ...s, skips: 0 }, s.round + 1, ctx);
  return startFinal(s, ctx);
}

function startFinal(s: QuiplashState, ctx: GameContext): QuiplashState {
  const d = drawPrompt(s.deck ?? newDeckState(), s.players, ctx);
  const base: QuiplashState = { ...s, round: s.rounds + 1, matchups: [], mIndex: 0, roundStart: { ...(ctx.scores ?? {}) } };
  if (!d) return { ...base, stage: 'finalWrite', exhausted: true };
  return { ...base, stage: 'finalWrite', deck: d.deck, exhausted: false, final: { prompt: d.prompt, answers: [], votes: {}, points: null } };
}

/** After the final: one leader wins; a tie → tiebreaker. Scores include ⚙️ edits. */
function afterFinal(s: QuiplashState, ctx: GameContext): QuiplashState {
  const scores = { ...(ctx.scores ?? {}) };
  const top = topScorers(s.players, scores);
  if (top.length <= 1) return { ...s, winners: top };
  const d = drawPrompt(s.deck ?? newDeckState(), top, ctx);
  if (!d) return { ...s, winners: top }; // no prompt left for the tied players → shared win (owner-review default)
  const big = top.length * 2 >= s.players.length;
  return { ...s, stage: 'tbWrite', tied: top, deck: d.deck, tb: { prompt: d.prompt, answers: [], big, votes: {} } };
}

function tbVoters(s: QuiplashState): string[] {
  if (!s.tb) return [];
  return s.tb.big ? [...s.players] : s.players.filter((p) => !s.tied.includes(p));
}

/** Votes a tiebreak voter must give: 2 different answers in a big tie (fewer when fewer legal answers exist). */
function tbVotesFor(s: QuiplashState, voter: string): number {
  if (!s.tb) return 0;
  const legal = s.tb.answers.filter((a) => a.author !== voter).length;
  return Math.min(s.tb.big ? TB_BIG_VOTES : 1, legal);
}

function tbWinners(s: QuiplashState): string[] {
  if (!s.tb) return [...s.tied];
  const counts: Record<string, number> = {};
  for (const list of Object.values(s.tb.votes)) for (const id of list) counts[id] = (counts[id] ?? 0) + 1;
  const tied = s.tied.filter((t) => s.players.includes(t));
  const byAuthor = (t: string) => s.tb!.answers.filter((a) => a.author === t).reduce((n, a) => n + (counts[a.id] ?? 0), 0);
  if (!tied.length) return [];
  const best = Math.max(...tied.map(byAuthor));
  return tied.filter((t) => byAuthor(t) === best);
}

function answerFor(prompt: QuipPrompt, author: string, authorIndex: number, raw: unknown): { text: string; safety: boolean } {
  const e = (raw ?? {}) as { text?: unknown; safety?: unknown };
  if (e.safety !== true && textOk(e.text)) return { text: clean(e.text), safety: false };
  void author;
  return { text: quipFor(prompt, authorIndex), safety: true };
}

function writingIssue(s: QuiplashState, playerId: string, payload: unknown): string | null {
  const own = s.matchups.filter((m) => m.authors.includes(playerId));
  const a = (payload as { answers?: unknown } | null)?.answers as Record<string, { text?: unknown; safety?: unknown }> | undefined;
  if (!a || typeof a !== 'object') return 'shape';
  if (Object.keys(a).some((k) => !own.some((m) => m.id === k))) return 'foreign';
  for (const m of own) {
    const e = a[m.id];
    if (!e || (e.safety !== true && !textOk(e.text))) return 'missing';
  }
  return null;
}

// ───────────────────────────────────────────────────────────── module

export const quiplashGame: GameModule<QuiplashState> = {
  key: 'quiplash',
  settingsSpec: QUIPLASH_SETTINGS,

  setup(ctx) {
    return {
      stage: 'intro',
      round: 0,
      rounds: Number(ctx.settings.rounds ?? 2),
      perPlayer: Number(ctx.settings.perPlayer ?? 2),
      finalVotes: Number(ctx.settings.finalVotes ?? 3),
      bonus: ctx.settings.bonus !== false,
      showExample: ctx.settings.showExample !== false,
      writeTimer: secondsToTimer(ctx.settings.writeSeconds ?? 90),
      voteTimer: secondsToTimer(ctx.settings.voteSeconds ?? 15),
      resultMs: Number(ctx.settings.resultSeconds ?? 7) * 1000,
      players: [...ctx.players],
      joinOrder: [...ctx.joinOrder],
      deck: ctx.content ? newDeckState() : null,
      exhausted: false,
      skips: 0,
      matchups: [],
      mIndex: 0,
      roundStart: {},
      final: null,
      tied: [],
      tb: null,
      completed: [],
      quiplashes: {},
      wins: {},
      winners: null,
    };
  },

  checkSetup(ctx: SetupContext) {
    // Owner-review default: minimum 3 players (2 authors + at least one voter per matchup)
    if (ctx.players.length < 3) return 'notAllowed';
    if (!ctx.content) return null;
    const rounds = Number(ctx.settings.rounds ?? 2);
    const per = Number(ctx.settings.perPlayer ?? 2);
    const needed = rounds * Math.ceil((ctx.players.length * per) / 2) + 1; // + the final prompt
    if (countDrawable(ctx.content, { cardTypes: PROMPT_TYPES }) < needed) return 'contentExhausted';
    // the admin player only gets prompts they have never seen (owner-only Test Night Seen)
    const admin = ctx.adminPlayers?.find((a) => ctx.players.includes(a));
    if (admin && countDrawable(ctx.content, { cardTypes: PROMPT_TYPES, unseenBy: [admin] }) < rounds * (per + 1) + 1) return 'contentExhausted';
    return null;
  },

  phase(s): PhaseInfo {
    const base = `r${s.round}.${s.skips}:${s.stage}`;
    const none = { submitters: [] as string[], addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: null };
    switch (s.stage) {
      case 'intro':
        // no starter: any phone taps Begin (design.md Topic 5)
        return { id: base, ...none, timer: null, nextBy: 'anyone' };
      case 'writing':
        return { id: base, ...none, submitters: s.exhausted ? [] : [...s.players], timer: s.exhausted ? null : s.writeTimer, addTimeAllowed: true };
      case 'vote': {
        const m = s.matchups[s.mIndex];
        return { id: `${base}.${m?.id ?? ''}`, ...none, submitters: m ? voters(s, m) : [], timer: s.voteTimer };
      }
      case 'reveal': {
        const m = s.matchups[s.mIndex];
        // automatic progression (design.md Topic 5: "no Next button — automatic countdown"); QUIPLASH! holds 2 s longer
        return { id: `${base}.${m?.id ?? ''}`, ...none, timer: s.resultMs + (m?.quiplash ? 2000 : 0) };
      }
      case 'scoreboard':
        return { id: base, ...none, timer: s.resultMs };
      case 'finalWrite':
        return { id: base, ...none, submitters: s.exhausted ? [] : [...s.players], timer: s.exhausted ? null : s.writeTimer, addTimeAllowed: true };
      case 'finalVote':
        return { id: base, ...none, submitters: [...s.players], timer: s.voteTimer };
      case 'finalReveal':
        // fewest → most, 900 ms each (motion.md), then the result time
        return { id: base, ...none, timer: s.resultMs + 900 * (s.final?.answers.length ?? 0) };
      case 'tbWrite':
        return { id: base, ...none, submitters: s.tied.filter((t) => s.players.includes(t)), timer: s.writeTimer, addTimeAllowed: true };
      case 'tbVote':
        return { id: base, ...none, submitters: tbVoters(s), timer: s.voteTimer };
      case 'tbReveal':
        return { id: base, ...none, timer: s.resultMs + 2000 };
    }
  },

  validateSubmission(s, playerId, payload) {
    if (s.stage === 'writing') {
      if (s.exhausted) return 'wrongPhase';
      return writingIssue(s, playerId, payload) ? 'invalidPayload' : null;
    }
    if (s.stage === 'vote') {
      const m = s.matchups[s.mIndex];
      if (!m || m.authors.includes(playerId)) return 'notYourTurn';
      const id = (payload as { answer?: unknown } | null)?.answer;
      return m.answers.some((a) => a.id === id) ? null : 'invalidPayload';
    }
    if (s.stage === 'finalWrite' || s.stage === 'tbWrite') {
      if (s.stage === 'tbWrite' && !s.tied.includes(playerId)) return 'notYourTurn';
      const p = (payload ?? {}) as { text?: unknown; safety?: unknown };
      return p.safety === true || textOk(p.text) ? null : 'invalidPayload';
    }
    if (s.stage === 'finalVote') {
      const f = s.final;
      const v = (payload as { votes?: unknown } | null)?.votes as Record<string, unknown> | undefined;
      if (!f || !v || typeof v !== 'object') return 'invalidPayload';
      let total = 0;
      for (const [id, n] of Object.entries(v)) {
        const a = f.answers.find((x) => x.id === id);
        if (!a || !Number.isInteger(n) || (n as number) < 0) return 'invalidPayload';
        if (a.author === playerId && (n as number) > 0) return 'notAllowed'; // never your own answer
        total += n as number;
      }
      return total === s.finalVotes ? null : 'invalidPayload';
    }
    if (s.stage === 'tbVote') {
      const tb = s.tb;
      if (!tb || !tbVoters(s).includes(playerId)) return 'notYourTurn';
      const list = (payload as { answers?: unknown } | null)?.answers;
      if (!Array.isArray(list) || new Set(list).size !== list.length || list.length !== tbVotesFor(s, playerId)) return 'invalidPayload';
      for (const id of list) {
        const a = tb.answers.find((x) => x.id === id);
        if (!a) return 'invalidPayload';
        if (a.author === playerId) return 'notAllowed';
      }
      return null;
    }
    return 'wrongPhase';
  },

  onPhaseEnd(s, input, ctx) {
    const byPlayer = new Map(input.entries.map((e) => [e.playerId, e.payload]));
    if (s.stage === 'writing') {
      if (s.exhausted) return { ok: false, code: 'wrongPhase' };
      // drafts are auto-submitted by the engine; anything missing (or unusable) → that prompt's Safety Quip
      const aids = ids(ctx, s.matchups.length * 2);
      const matchups = s.matchups.map((m, i) => {
        const list = m.authors.map((author, k) => {
          const mine = (byPlayer.get(author) as { answers?: Record<string, unknown> } | undefined)?.answers?.[m.id];
          const a = answerFor(m.prompt, author, k, mine);
          return { id: aids[i * 2 + k]!, author, text: a.text, dir: detect(a.text).dir, safety: a.safety };
        });
        return { ...m, answers: shuffle(list, ctx.rng) }; // random A / B (never by author or arrival)
      });
      const r = openMatchup({ ...s, matchups }, 0, ctx);
      return { ok: true, state: r.state, awards: r.awards };
    }
    if (s.stage === 'vote') {
      const m = s.matchups[s.mIndex]!;
      const votes = Object.fromEntries(input.entries.map((e) => [e.playerId, (e.payload as { answer: string }).answer]));
      const r = revealMatchup({ ...s, matchups: s.matchups.map((x, i) => (i === s.mIndex ? { ...m, votes } : x)) }, ctx);
      return { ok: true, state: r.state, awards: r.awards };
    }
    if (s.stage === 'reveal') {
      const r = openMatchup(s, s.mIndex + 1, ctx);
      return { ok: true, state: r.state, awards: r.awards };
    }
    if (s.stage === 'scoreboard') return { ok: true, state: afterScoreboard(s, ctx) };
    if (s.stage === 'finalWrite') {
      if (s.exhausted || !s.final) return { ok: false, code: 'wrongPhase' };
      const f = s.final;
      const aids = ids(ctx, s.players.length);
      const list = s.players.map((p, k) => {
        const a = answerFor(f.prompt, p, k, byPlayer.get(p));
        return { id: aids[k]!, author: p, text: a.text, dir: detect(a.text).dir, safety: a.safety };
      });
      return { ok: true, state: { ...s, stage: 'finalVote', final: { ...f, answers: shuffle(list, ctx.rng) } } };
    }
    if (s.stage === 'finalVote') {
      const f = s.final!;
      const award = 'final';
      if (s.completed.includes(award)) return { ok: true, state: { ...s, stage: 'finalReveal' } };
      // a partial draft counts what it has (never more than the allowed votes, never your own answer)
      const votes: Record<string, Record<string, number>> = {};
      for (const [voter, raw] of byPlayer) {
        const v = ((raw ?? {}) as { votes?: Record<string, number> }).votes ?? {};
        let left = s.finalVotes;
        const clean1: Record<string, number> = {};
        for (const [id, n] of Object.entries(v)) {
          const a = f.answers.find((x) => x.id === id);
          if (!a || a.author === voter || !Number.isInteger(n) || n <= 0) continue;
          const take = Math.min(n, left);
          if (take > 0) clean1[id] = take;
          left -= take;
        }
        votes[voter] = clean1;
      }
      const { points, counts } = scoreFinal(f.answers, votes, s.rounds);
      const top = Math.max(0, ...Object.values(counts));
      const wins = { ...s.wins };
      if (top > 0) for (const a of f.answers) if (counts[a.id] === top) wins[a.author] = [...(wins[a.author] ?? []), { kind: 'final', round: s.round, prompt: f.prompt.text, promptDir: f.prompt.dir, text: a.text, dir: a.dir, points: points[a.author] ?? 0, quiplash: false, votes: counts[a.id] ?? 0 }];
      return { ok: true, state: { ...s, stage: 'finalReveal', final: { ...f, votes, points }, wins, completed: [...s.completed, award] }, awards: onlyPlayers(points, s.players) };
    }
    if (s.stage === 'finalReveal') return { ok: true, state: afterFinal(s, ctx) };
    if (s.stage === 'tbWrite') {
      const tb = s.tb!;
      const tied = s.tied.filter((t) => s.players.includes(t));
      const aids = ids(ctx, tied.length);
      const list = tied.map((p, k) => {
        const a = answerFor(tb.prompt, p, k, byPlayer.get(p));
        return { id: aids[k]!, author: p, text: a.text, dir: detect(a.text).dir, safety: a.safety };
      });
      const next: QuiplashState = { ...s, stage: 'tbVote', tb: { ...tb, answers: shuffle(list, ctx.rng) } };
      if (!tbVoters(next).some((v) => tbVotesFor(next, v) > 0)) return { ok: true, state: { ...next, stage: 'tbReveal' } };
      return { ok: true, state: next };
    }
    if (s.stage === 'tbVote') {
      const votes = Object.fromEntries(input.entries.map((e) => [e.playerId, [...((e.payload as { answers: string[] }).answers ?? [])]]));
      return { ok: true, state: { ...s, stage: 'tbReveal', tb: { ...s.tb!, votes } } };
    }
    if (s.stage === 'tbReveal') return { ok: true, state: { ...s, winners: tbWinners(s) } };
    return { ok: false, code: 'wrongPhase' };
  },

  onNext(s, ctx) {
    if (s.stage === 'intro') return { ok: true, state: startRound(s, 1, ctx) };
    return { ok: false, code: 'wrongPhase' };
  },

  handleAction() {
    return { ok: false, code: 'wrongPhase' };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    if (mode === 'timeoutRules') return s; // their answers become Safety Quips / their vote stays missing
    const players = s.players.filter((p) => p !== playerId);
    let next: QuiplashState = { ...s, players };
    if (players.length < 2) return { ...next, winners: players };
    if (s.stage === 'tbWrite' || s.stage === 'tbVote' || s.stage === 'tbReveal') {
      const tied = s.tied.filter((t) => t !== playerId);
      next = { ...next, tied };
      if (tied.length <= 1) return { ...next, winners: tied.length ? tied : topScorers(players, ctx.scores ?? {}) };
    }
    // a departed author's matchup still plays (their answer is a Safety Quip if they never wrote); they score nothing
    return next;
  },

  skipRound(s, ctx) {
    // ⚙️ Skip round — owner-review defaults (not written for Quiplash):
    if (s.stage === 'intro') return startRound(s, 1, ctx);
    if (s.stage === 'writing') return startRound({ ...s, skips: s.skips + 1 }, s.round, ctx); // fresh prompts, same round
    if (s.stage === 'vote' || s.stage === 'reveal') {
      // this matchup is thrown away (nobody scores) → the next matchup
      const matchups = s.matchups.map((m, i) => (i === s.mIndex && !m.done ? { ...m, skipped: true, done: true } : m));
      return openMatchup({ ...s, matchups }, s.mIndex + 1, ctx).state;
    }
    if (s.stage === 'scoreboard') return afterScoreboard(s, ctx);
    if (s.stage === 'finalWrite' || s.stage === 'finalVote' || s.stage === 'finalReveal') return afterFinal(s, ctx);
    return { ...s, winners: s.tied.filter((t) => s.players.includes(t)) }; // tiebreaker skipped → shared win
  },

  deck: (s) => s.deck,
  contentExhausted: (s) => s.exhausted,
  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],
  checkWinner(s) {
    return s.winners && s.winners.length ? { kind: 'winners', winners: [...s.winners] } : { kind: 'none' };
  },

  projectorView(s, scores) {
    const m = s.matchups[s.mIndex];
    const matchupReveal = s.stage === 'reveal' && m;
    const pct = matchupReveal && m ? scoreMatchup(m.answers, m.votes, multiplier(s.round), s.bonus).pct : null;
    const f = s.final;
    const finalCounts = f && s.stage === 'finalReveal' ? scoreFinal(f.answers, f.votes, s.rounds).counts : null;
    const tb = s.tb;
    const tbReveal = s.stage === 'tbReveal' && tb;
    return {
      quiplash: true,
      stage: s.stage,
      round: s.round,
      rounds: s.rounds,
      players: s.players,
      settings: { showExample: s.showExample, bonus: s.bonus, finalVotes: s.finalVotes, perPlayer: s.perPlayer },
      matchupNo: s.stage === 'vote' || s.stage === 'reveal' ? s.mIndex + 1 : null,
      matchupCount: s.matchups.length,
      // anonymous during the vote; authors, voters, % and points only at the reveal
      matchup:
        m && (s.stage === 'vote' || s.stage === 'reveal')
          ? {
              prompt: { text: m.prompt.text, dir: m.prompt.dir },
              answers: m.answers.map((a) => ({
                id: a.id,
                text: a.text,
                dir: a.dir,
                ...(matchupReveal ? { author: a.author, safety: a.safety, voters: Object.keys(m.votes).filter((v) => m.votes[v] === a.id), pct: pct![a.id] ?? 0, points: m.points?.[a.author] ?? 0 } : {}),
              })),
              quiplash: matchupReveal ? m.quiplash : null,
              skipped: m.skipped,
            }
          : null,
      final:
        f && ['finalWrite', 'finalVote', 'finalReveal'].includes(s.stage)
          ? {
              prompt: { text: f.prompt.text, dir: f.prompt.dir },
              answers:
                s.stage === 'finalVote'
                  ? f.answers.map((a, i) => ({ id: a.id, n: i + 1, text: a.text, dir: a.dir }))
                  : s.stage === 'finalReveal'
                    ? [...f.answers]
                        .map((a) => ({ id: a.id, text: a.text, dir: a.dir, author: a.author, votes: finalCounts![a.id] ?? 0, voters: Object.entries(f.votes).flatMap(([v, per]) => Array.from({ length: per[a.id] ?? 0 }, () => v)), points: f.points?.[a.author] ?? 0 }))
                        .sort((x, y) => x.votes - y.votes)
                    : [],
            }
          : null,
      tied: s.tied,
      tiebreak: tb && s.stage.startsWith('tb') ? { prompt: { text: tb.prompt.text, dir: tb.prompt.dir }, big: tb.big, answers: s.stage === 'tbWrite' ? [] : tb.answers.map((a) => ({ id: a.id, text: a.text, dir: a.dir, ...(tbReveal ? { author: a.author, voters: Object.keys(tb.votes).filter((v) => tb.votes[v]!.includes(a.id)) } : {}) })), winners: tbReveal ? tbWinners(s) : null } : null,
      roundStart: s.stage === 'scoreboard' ? s.roundStart : null,
      quiplashes: s.quiplashes,
      bestLines: Object.fromEntries(Object.entries(s.wins).map(([p, list]) => [p, [...list].sort((a, b) => b.points - a.points)[0] ?? null])),
      exhausted: s.exhausted,
      scores,
      finalScores: scores,
    };
  },

  playerView(s, me) {
    const m = s.matchups[s.mIndex];
    const myMatchups = s.matchups.filter((x) => x.authors.includes(me));
    const f = s.final;
    const tb = s.tb;
    const isAuthor = !!m && m.authors.includes(me);
    return {
      quiplash: true,
      stage: s.stage,
      round: s.round,
      rounds: s.rounds,
      players: s.players,
      settings: { showExample: s.showExample, bonus: s.bonus, finalVotes: s.finalVotes, perPlayer: s.perPlayer },
      // writing: only MY prompts (never the other author) + my own Safety Quip for each
      prompts:
        s.stage === 'writing' && !s.exhausted
          ? myMatchups.map((x) => ({ id: x.id, text: x.prompt.text, dir: x.prompt.dir, textAr: x.prompt.textAr, quip: quipFor(x.prompt, x.authors.indexOf(me)) }))
          : s.stage === 'finalWrite' && f && !s.exhausted
            ? [{ id: 'final', text: f.prompt.text, dir: f.prompt.dir, textAr: f.prompt.textAr, quip: quipFor(f.prompt, s.players.indexOf(me)) }]
            : s.stage === 'tbWrite' && tb && s.tied.includes(me)
              ? [{ id: 'tb', text: tb.prompt.text, dir: tb.prompt.dir, textAr: tb.prompt.textAr, quip: quipFor(tb.prompt, s.tied.indexOf(me)) }]
              : [],
      matchup:
        m && (s.stage === 'vote' || s.stage === 'reveal')
          ? {
              prompt: { text: m.prompt.text, dir: m.prompt.dir, textAr: m.prompt.textAr },
              mine: isAuthor,
              // the two authors see only their own answer; voters both (anonymous)
              answers: isAuthor ? m.answers.filter((a) => a.author === me).map((a) => ({ id: a.id, text: a.text, dir: a.dir })) : m.answers.map((a) => ({ id: a.id, text: a.text, dir: a.dir })),
              myPoints: s.stage === 'reveal' && isAuthor ? (m.points?.[me] ?? 0) : null,
              myQuiplash: s.stage === 'reveal' && m.quiplash === me,
            }
          : null,
      final:
        f && (s.stage === 'finalVote' || s.stage === 'finalReveal')
          ? {
              prompt: { text: f.prompt.text, dir: f.prompt.dir, textAr: f.prompt.textAr },
              answers: s.stage === 'finalVote' ? f.answers.map((a, i) => ({ id: a.id, n: i + 1, text: a.text, dir: a.dir, mine: a.author === me })).filter((a) => !a.mine) : [],
              myPoints: s.stage === 'finalReveal' ? (f.points?.[me] ?? 0) : null,
            }
          : null,
      tiebreak:
        tb && s.stage.startsWith('tb')
          ? {
              prompt: { text: tb.prompt.text, dir: tb.prompt.dir, textAr: tb.prompt.textAr },
              tied: s.tied.includes(me),
              big: tb.big,
              votesToGive: s.stage === 'tbVote' && tbVoters(s).includes(me) ? tbVotesFor(s, me) : 0,
              answers: s.stage === 'tbVote' ? tb.answers.filter((a) => a.author !== me).map((a) => ({ id: a.id, text: a.text, dir: a.dir })) : [],
              winners: s.stage === 'tbReveal' ? tbWinners(s) : null,
            }
          : null,
      tied: s.tied,
      myQuiplashes: s.quiplashes[me] ?? 0,
      myWins: s.wins[me] ?? [],
      exhausted: s.exhausted,
    };
  },
};
