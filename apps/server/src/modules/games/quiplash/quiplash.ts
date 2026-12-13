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
 * Regular rounds (default 2): every player gets EXACTLY two prompts (owner 2026-12-13: no setting, never an extra
 * prompt) and every prompt goes to exactly two different players → N players = N matchups per round (a random cycle).
 * Minimum 4 players (owner 2026-12-13). Safety Quips are reserved per prompt on the server: never the same
 * automatic answer for two authors of one prompt (shared final / tiebreak prompts included). Writing (90 s, +30 s, edits, drafts auto-submitted; nothing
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
  /** stored Arabic translations of the quips (same order), when available */
  quipsAr: string[];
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
  /** Safety Quip reservations: prompt drawId → player → quip index (server-side; restart-safe) */
  quipRes: Record<string, Record<string, number>>;
  /** votes each player gives in the final (frozen when the final starts; see finalVoteCount) */
  finalVotes: number;
  /** the setup choice (2 or 3) for 5+ players; absent in states saved before 2026-12-13 */
  finalSetting?: number;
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
  // decisions.md §6 + owner 2026-12-13: 2 rounds + final · exactly 2 prompts per player (fixed) · 90 s write · 15 s vote · QUIPLASH! bonus.
  // Ranges, final votes, result time and the bonus default are not written → owner-review defaults.
  rounds: { kind: 'int', default: 2, min: 1, max: 3 },
  writeSeconds: { kind: 'seconds', default: 90, min: 30, max: 240, allowNoLimit: true, label: 'Writing time', step: 15 },
  voteSeconds: { kind: 'seconds', default: 15, min: 5, max: 60, allowNoLimit: true, label: 'Voting time', step: 5 },
  // owner 2026-12-13 (clarification B): 5+ players → 2 or 3 votes each (default 3); exactly 4 → always 2
  finalVotes: { kind: 'int', default: 3, min: 2, max: 3 },
  resultSeconds: { kind: 'int', default: 7, min: 4, max: 20 },
  bonus: { kind: 'bool', default: true },
  showExample: { kind: 'bool', default: true },
} as const;

export const QUIP_MAX = 80;
const PROMPT_TYPES = ['prompt'];
const QUIPLASH_BONUS = 250;
/** Owner 2026-12-13: exactly two prompts per player in every regular round; at least four players. */
export const PROMPTS_PER_PLAYER = 2;
export const QUIPLASH_MIN_PLAYERS = 4;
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
 * Pairs for one regular round (owner 2026-12-13): every player is in EXACTLY two pairs and each pair has two
 * DIFFERENT players → a random cycle p0-p1, p1-p2, …, p(n-1)-p0: n players → n matchups, no repeated pair when n ≥ 3,
 * never an extra prompt. Fewer than 3 players → no pairs (the game cannot continue a regular round).
 */
export function assignPairs(players: readonly string[], rng: GameContext['rng']): [string, string][] {
  if (players.length < 3) return [];
  const order = shuffle([...players], rng);
  return order.map((p, i) => [p, order[(i + 1) % order.length]!] as [string, string]);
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
    quipsAr: [...(rec.secrets.safetyQuipsAr ?? [])],
  };
  return { deck: seen, prompt };
}

const normQuip = (q: string) => clean(q).toLowerCase();

/**
 * Reserves a Safety Quip of `prompt` for `player` (server-side, restart-safe in the state): idempotent (a player keeps
 * the quip already reserved), never an index or a (normalised) text already reserved by another author of the same
 * prompt. null → no distinct stored quip left (QL-UI-11: never duplicated).
 */
function reserveQuip(s: QuiplashState, prompt: QuipPrompt, player: string): { state: QuiplashState; index: number | null } {
  const res = s.quipRes[prompt.drawId] ?? {};
  if (player in res) return { state: s, index: res[player]! };
  const usedIdx = new Set(Object.values(res));
  const usedText = new Set([...usedIdx].map((i) => normQuip(prompt.quips[i] ?? '')));
  const i = prompt.quips.findIndex((q, k) => !usedIdx.has(k) && clean(q).length > 0 && !usedText.has(normQuip(q)));
  if (i < 0) return { state: s, index: null };
  return { state: { ...s, quipRes: { ...s.quipRes, [prompt.drawId]: { ...res, [player]: i } } }, index: i };
}

function reservedQuip(s: QuiplashState, prompt: QuipPrompt, player: string): { text: string; textAr: string | null } | null {
  const i = s.quipRes[prompt.drawId]?.[player];
  if (i === undefined) return null;
  return { text: prompt.quips[i] ?? '', textAr: prompt.quipsAr[i] ?? null };
}

/** Phone view of MY Safety Quip on a prompt: only my reserved quip (+ its stored Arabic), never another author's. */
function quipView(s: QuiplashState, prompt: QuipPrompt, me: string): { quip: string | null; quipAr: string | null; quipsLeft: boolean } {
  const mine = reservedQuip(s, prompt, me);
  return { quip: mine?.text ?? null, quipAr: mine?.textAr ?? null, quipsLeft: !!mine || quipsLeft(s, prompt) };
}

/** Are there distinct stored quips left for another author of this prompt? */
function quipsLeft(s: QuiplashState, prompt: QuipPrompt): boolean {
  return reserveQuip(s, prompt, '\u0000probe').index !== null;
}

function multiplier(round: number): number {
  return round; // round 1 ×1, round 2 ×2 (decisions.md), round 3 ×3 (provisional)
}

function startRound(s: QuiplashState, round: number, ctx: GameContext): QuiplashState {
  const pairs = assignPairs(s.players, ctx.rng);
  if (!pairs.length) return { ...s, winners: topScorers(s.players, ctx.scores ?? {}) }; // < 3 players left → the leaders win
  let deck = s.deck ?? newDeckState();
  const matchups: Matchup[] = [];
  const mids = ids(ctx, pairs.length);
  for (const [i, pair] of pairs.entries()) {
    const d = drawPrompt(deck, pair, ctx);
    if (!d) return { ...s, stage: 'writing', round, matchups: [], mIndex: 0, exhausted: true, deck };
    deck = d.deck;
    matchups.push({ id: mids[i]!, prompt: d.prompt, authors: pair, answers: [], votes: {}, points: null, quiplash: null, done: false, skipped: false });
  }
  // each author of a regular prompt gets their own (distinct) stored Safety Quip up front
  let next: QuiplashState = { ...s, stage: 'writing', round, matchups, mIndex: 0, deck, exhausted: false, roundStart: { ...(ctx.scores ?? {}) } };
  for (const m of matchups) for (const a of m.authors) next = reserveQuip(next, m.prompt, a).state;
  return next;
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

/** Owner 2026-12-13 (clarification B): exactly 4 players (or fewer, after departures) → 2 votes; 5+ → the setting. */
export function finalVoteCount(players: number, setting: number): number {
  return players <= 4 ? 2 : clampVotes(setting);
}

function clampVotes(v: unknown): number {
  const n = Number(v ?? 3);
  return n === 2 ? 2 : 3;
}

function startFinal(s: QuiplashState, ctx: GameContext): QuiplashState {
  const d = drawPrompt(s.deck ?? newDeckState(), s.players, ctx);
  const base: QuiplashState = { ...s, finalVotes: finalVoteCount(s.players.length, s.finalSetting ?? s.finalVotes), round: s.rounds + 1, matchups: [], mIndex: 0, roundStart: { ...(ctx.scores ?? {}) } };
  if (!d) return { ...base, stage: 'finalWrite', exhausted: true };
  return { ...base, stage: 'finalWrite', finalVotes: finalVoteCount(s.players.length, s.finalSetting ?? s.finalVotes), deck: d.deck, exhausted: false, final: { prompt: d.prompt, answers: [], votes: {}, points: null } };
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

/**
 * Shared prompt (final / tiebreak) at the end of writing: typed answers (submission or usable draft) first — their
 * unused Safety Quip reservations are released — then players who reserved a quip use it, then everyone else gets a
 * distinct free quip in a random order; none left → no answer (never a duplicate).
 */
function sharedAnswers(s: QuiplashState, prompt: QuipPrompt, authors: readonly string[], byPlayer: Map<string, unknown>, aids: string[], ctx: GameContext): { state: QuiplashState; list: QuipAnswer[] } {
  const typed = (p: string) => {
    const e = (byPlayer.get(p) ?? {}) as { text?: unknown; safety?: unknown };
    return e.safety !== true && textOk(e.text) ? clean(e.text) : null;
  };
  const res = { ...(s.quipRes[prompt.drawId] ?? {}) };
  for (const p of authors) if (typed(p) !== null) delete res[p];
  let st: QuiplashState = { ...s, quipRes: { ...s.quipRes, [prompt.drawId]: res } };
  const list: QuipAnswer[] = [];
  const push = (p: string, text: string, safety: boolean) => list.push({ id: aids[list.length]!, author: p, text, dir: detect(text).dir, safety });
  for (const p of authors) {
    const text = typed(p);
    if (text !== null) push(p, text, false);
  }
  const rest = authors.filter((p) => typed(p) === null);
  const order = [...rest.filter((p) => p in res), ...shuffle(rest.filter((p) => !(p in res)), ctx.rng)];
  for (const p of order) {
    const r0 = reserveQuip(st, prompt, p);
    st = r0.state;
    if (r0.index !== null) push(p, clean(prompt.quips[r0.index]!), true);
  }
  return { state: st, list };
}

/** Final voters: everyone with at least one answer that is not their own. */
function finalVoters(s: QuiplashState): string[] {
  const f = s.final;
  if (!f) return [];
  return s.players.filter((p) => f.answers.some((a) => a.author !== p));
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

/**
 * The author's answer: a usable typed text (submission or draft) wins; otherwise their reserved Safety Quip (reserved
 * now if none yet and a distinct one is left). null → no distinct quip left → no answer (shared prompts only).
 */
function answerFor(s: QuiplashState, prompt: QuipPrompt, author: string, raw: unknown): { state: QuiplashState; answer: { text: string; safety: boolean } | null } {
  const e = (raw ?? {}) as { text?: unknown; safety?: unknown };
  if (e.safety !== true && textOk(e.text)) return { state: s, answer: { text: clean(e.text), safety: false } };
  const r = reserveQuip(s, prompt, author);
  if (r.index === null) return { state: s, answer: null };
  return { state: r.state, answer: { text: clean(prompt.quips[r.index]!), safety: true } };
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
  /** Live timer editing (2026-12-14): setting → the state field the phases read (applies from the next phase). */
  timerFields: { writeSeconds: 'writeTimer', voteSeconds: 'voteTimer' },
  settingsSpec: QUIPLASH_SETTINGS,
  minPlayers: QUIPLASH_MIN_PLAYERS,

  setup(ctx) {
    return {
      stage: 'intro',
      round: 0,
      rounds: Number(ctx.settings.rounds ?? 2),
      quipRes: {},
      finalSetting: clampVotes(ctx.settings.finalVotes),
      finalVotes: finalVoteCount(ctx.players.length, clampVotes(ctx.settings.finalVotes)),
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
    // Owner 2026-12-13: minimum 4 players
    if (ctx.players.length < QUIPLASH_MIN_PLAYERS) return 'notAllowed';
    if (!ctx.content) return null;
    const rounds = Number(ctx.settings.rounds ?? 2);
    const per = PROMPTS_PER_PLAYER;
    const needed = rounds * ctx.players.length + 1; // n matchups per round + the final prompt
    if (countDrawable(ctx.content, { cardTypes: PROMPT_TYPES }) < needed) return 'contentExhausted';
    // the admin player only gets prompts they have never seen (owner-only Test Night Seen)
    const admin = ctx.adminPlayers?.find((a) => ctx.players.includes(a));
    if (admin && countDrawable(ctx.content, { cardTypes: PROMPT_TYPES, unseenBy: [admin] }) < rounds * per + 2) return 'contentExhausted'; // + final + a possible tiebreak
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
        return { id: base, ...none, submitters: finalVoters(s), timer: s.voteTimer };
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
      const prompt = s.stage === 'finalWrite' ? s.final?.prompt : s.tb?.prompt;
      if (p.safety === true) return prompt && reservedQuip(s, prompt, playerId) ? null : 'invalidPayload'; // reserve first (handleAction)
      return textOk(p.text) ? null : 'invalidPayload';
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
      let st = s;
      const matchups = s.matchups.map((m, i) => {
        const list = m.authors.map((author, k) => {
          const mine = (byPlayer.get(author) as { answers?: Record<string, unknown> } | undefined)?.answers?.[m.id];
          const r0 = answerFor(st, m.prompt, author, mine);
          st = r0.state;
          const a = r0.answer ?? { text: '…', safety: true }; // regular prompts always hold 2 distinct quips (pre-reserved)
          return { id: aids[i * 2 + k]!, author, text: a.text, dir: detect(a.text).dir, safety: a.safety };
        });
        return { ...m, answers: shuffle(list, ctx.rng) }; // random A / B (never by author or arrival)
      });
      const r = openMatchup({ ...st, matchups }, 0, ctx);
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
      const { state: st, list } = sharedAnswers(s, f.prompt, s.players, byPlayer, aids, ctx);
      const next: QuiplashState = { ...st, stage: 'finalVote', final: { ...f, answers: shuffle(list, ctx.rng) } };
      if (!finalVoters(next).length) return { ok: true, state: { ...next, stage: 'finalReveal', final: { ...next.final!, votes: {}, points: {} }, completed: [...next.completed, 'final'] } };
      return { ok: true, state: next };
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
      const { state: st, list } = sharedAnswers(s, tb.prompt, tied, byPlayer, aids, ctx);
      const next: QuiplashState = { ...st, stage: 'tbVote', tb: { ...tb, answers: shuffle(list, ctx.rng) } };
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

  handleAction(s, playerId, action) {
    // { type: 'safetyQuip' } — reserve a distinct stored Safety Quip for this player on the shared final / tiebreak
    // prompt (idempotent; simultaneous requests are serialised by the engine; regular prompts are pre-reserved).
    const a = (action ?? {}) as { type?: unknown };
    if (a.type !== 'safetyQuip') return { ok: false, code: 'invalidPayload' };
    const prompt = s.stage === 'finalWrite' ? s.final?.prompt : s.stage === 'tbWrite' && s.tied.includes(playerId) ? s.tb?.prompt : undefined;
    if (!prompt || !s.players.includes(playerId) || s.exhausted) return { ok: false, code: 'wrongPhase' };
    const r = reserveQuip(s, prompt, playerId);
    if (r.index === null) return { ok: false, code: 'contentExhausted' };
    return { ok: true, state: r.state };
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
      settings: { showExample: s.showExample, bonus: s.bonus, finalVotes: s.finalVotes, perPlayer: PROMPTS_PER_PLAYER },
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
                ...(matchupReveal ? { author: a.author, voters: Object.keys(m.votes).filter((v) => m.votes[v] === a.id), pct: pct![a.id] ?? 0, points: m.points?.[a.author] ?? 0 } : {}),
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
      settings: { showExample: s.showExample, bonus: s.bonus, finalVotes: s.finalVotes, perPlayer: PROMPTS_PER_PLAYER },
      // writing: only MY prompts (never the other author) + my own Safety Quip for each
      prompts:
        s.stage === 'writing' && !s.exhausted
          ? myMatchups.map((x) => ({ id: x.id, text: x.prompt.text, dir: x.prompt.dir, textAr: x.prompt.textAr, ...quipView(s, x.prompt, me) }))
          : s.stage === 'finalWrite' && f && !s.exhausted
            ? [{ id: 'final', text: f.prompt.text, dir: f.prompt.dir, textAr: f.prompt.textAr, ...quipView(s, f.prompt, me) }]
            : s.stage === 'tbWrite' && tb && s.tied.includes(me)
              ? [{ id: 'tb', text: tb.prompt.text, dir: tb.prompt.dir, textAr: tb.prompt.textAr, ...quipView(s, tb.prompt, me) }]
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
