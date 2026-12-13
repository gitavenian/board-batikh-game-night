import type { Language } from '@board-batikh/shared';
import type { GameContext, GameModule, PhaseInfo } from '../../engine';
import { secondsToTimer, shuffle } from '../../engine';
import { drawCards, markSeen, newDeckState, pickDraw, releaseDraw } from '../../selection/deck';
import type { DeckState } from '../../selection/types';
import { detect } from '../cah/cah-rules';
import { checkpointDue, scoreboardSettings, scoreCheckAction, standings } from '../shared/score-check';
import { fishyRotationsFor, MIN_PLAYERS } from '../shared/adaptive';

/**
 * SOUNDS FISHY (decisions.md §9 — full original scoring; design.md Topics 5–6; ux-ui.md "Sounds Fishy";
 * owner brief 2026-12-10).
 *
 * Every participant is the Guesser once, in join order starting with the night's rotating starter.
 * intro → choosing (Guesser: N private random questions unseen by them — no timer — or Personal) →
 * [writing (a random non-Guesser writes question + real answer; writing timer, +30 s)] → thinking (fish
 * dealt on the server: 1 True Blue Kipper + Red Herrings; Kipper AND Herrings privately get the real
 * answer, the Guesser never; thinking timer, +30 s) → answers (said out loud; the Guesser taps who talks
 * next, everyone once) → removing (Guesser removes fish one by one with confirmation, or Stop & bank) →
 * result (truth, every role, everyone's points — awarded exactly once) → scoreboard ("The catch so far";
 * this round's Guesser taps Next) → next Guesser. After the last round: the single highest total wins; a tie
 * → tiebreaker (all tied players guess at once on a question unseen by all of them; non-tied players are the
 * fish; each tied player secretly locks in a Kipper pick; picks revealed together, then the Kipper).
 *
 * Seen (strict): only the PICKED factual question is marked Seen for everyone playing (persisted for real
 * nights; in test nights only the designated admin player's Seen persists — ContentHistoryService). Options
 * never offered to a Guesser who has seen them; a tiebreak question is unseen by every tied player. Personal
 * questions are temporary — no card, no Seen, no repetition history.
 */

export type FishyStage = 'intro' | 'choosing' | 'writing' | 'thinking' | 'answers' | 'removing' | 'result' | 'scoreboard' | 'picking' | 'tiebreakResult';
export type FishRole = 'kipper' | 'herring';
export type RoundOutcome = 'stopped' | 'allHerrings' | 'kipperCaught';

export interface FishyQuestion {
  /** practice = one of the three synthetic practice fixtures (Test Night practice mode — no card, no Seen). */
  kind: 'card' | 'personal' | 'practice';
  drawId: string | null;
  text: string;
  dir: 'ltr' | 'rtl';
  language: Language | null;
  /** Arabic display of an English card (private Translate on phones). */
  textAr: string | null;
  /** Secret until the reveal — only Kipper / Herrings while playing. */
  answer: string;
  answerAr: string | null;
  writer: string | null;
}

export interface RoundLog {
  id: string;
  round: number;
  tiebreak: boolean;
  guessers: string[];
  kipper: string;
  outcome: RoundOutcome | 'tiebreak';
  removed: string[];
  points: Record<string, number>;
  question: { text: string; dir: 'ltr' | 'rtl'; personal: boolean };
  answer: string;
}

export interface FishyState {
  stage: FishyStage;
  /** 1-based regular round (= index in the Guesser order + 1). */
  round: number;
  skips: number;
  players: string[];
  joinOrder: string[];
  starter: string;
  /** Fixed Guesser order (join order from the rotating starter); each participant guesses once. */
  order: string[];
  /** Global turn index (order[turn % order.length] guesses); rotations × order.length turns in all. */
  turn: number;
  /** Rotations chosen at setup (1 = everyone guesses once, 2 = twice). Optional for older saves (1). */
  rotations?: number;
  /** Legacy (before 2026-12-13 corrections): one extra rotation flag; read as extraRotations = 1. */
  extraRotation?: boolean;
  /** Extra complete rotations added (owner 2026-12-13): everyone still tied → another one (repeated); target mode → until reached. */
  extraRotations?: number;
  /** Game length mode (owner 2026-12-13, SF-4): 'rotations' (default) or 'target' (first full rotation end with someone ≥ target). */
  lengthMode?: 'rotations' | 'target';
  target?: number;
  /** SF-3 special tiebreak round in progress: the tied players competing (the one non-tied player is the Guesser). */
  special?: string[] | null;
  /** Periodic scoreboard + Score Check overlay (owner 2026-12-13). */
  scoreEvery?: string;
  scoreMs?: number;
  scoreCheck?: boolean;
  /** Current Guesser(s): one in a regular round; every tied player in the tiebreaker. */
  guessers: string[];
  thinkTimer: number | 'noLimit';
  writeTimer: number | 'noLimit';
  optionCount: number;
  showExample: boolean;
  /**
   * Spoiler-safe practice (Test Nights only; owner brief 2026-12-12): every Guesser is offered the SAME three
   * synthetic practice questions all game (repeatable, also after Skip / in the tiebreaker). The real deck is never
   * drawn from → no Seen, no shown/name history, no repetition. Personal questions still work. Optional for states
   * saved before this option existed.
   */
  practice?: boolean;
  deck: DeckState | null;
  offers: string[];
  writer: string | null;
  question: FishyQuestion | null;
  /** Secret fish roles of this round (server only until the reveal; each fish sees only their own). */
  roles: Record<string, FishRole>;
  /** Fish in their projector order (shuffled once when dealt). */
  fish: string[];
  spoken: string[];
  speaker: string | null;
  removed: string[];
  outcome: RoundOutcome | null;
  /** Points of the finished round (result stage) — awarded once with the result. */
  roundPoints: Record<string, number> | null;
  log: RoundLog[];
  completed: string[];
  tiebreak: boolean;
  picks: Record<string, string>;
  /** Final winners (set after the last round or the tiebreaker) → the engine ends the game. */
  winners: string[] | null;
}

export const FISHY_SETTINGS = {
  // decisions.md §9: thinking 15 s · personal writing 30 s · question options 2 · rounds = everyone guesses once.
  // Ranges are not written for Sounds Fishy → owner-review defaults (flagged in decisions.md).
  thinkSeconds: { kind: 'seconds', default: 15, min: 5, max: 60, allowNoLimit: true, label: 'Thinking time', step: 5 },
  writeSeconds: { kind: 'seconds', default: 30, min: 10, max: 120, allowNoLimit: true, label: 'Personal writing time', step: 10 },
  options: { kind: 'int', default: 2, min: 1, max: 4 },
  showExample: { kind: 'bool', default: true },
  // Spoiler-safe practice: three fixed synthetic questions for every Guesser; refused in Real Nights (server).
  practice: { kind: 'bool', default: false, testNightOnly: true },
  // Game length (owner 2026-12-13): everyone guesses once (default) or twice — equal turns for everybody
  rotations: { kind: 'int', default: 1, min: 1, max: 2 },
  // Owner 2026-12-13 (SF-4): alternative target-score mode — checked only when a full rotation ends
  lengthMode: { kind: 'enum', default: 'rotations', options: ['rotations', 'target'] },
  targetScore: { kind: 'int', default: 10, min: 6, max: 20 },
  // Score Check + periodic scoreboard (owner 2026-12-13): working default halfway through the rotation(s)
  ...scoreboardSettings('half', true),
} as const;

/**
 * The three practice questions: neutral synthetic fixtures (NOT deck content, never stored as cards). Answers are
 * invented on purpose — the point is to rehearse the flow (roles, speaking, removing, scoring), not to learn facts.
 */
export const PRACTICE_QUESTIONS: readonly { id: string; text: string; answer: string }[] = [
  { id: 'practice:a', text: 'Practice question A · What is the test robot’s favourite snack?', answer: 'Bolts with jam' },
  { id: 'practice:b', text: 'Practice question B · What colour is the practice fish?', answer: 'Teal with orange spots' },
  { id: 'practice:c', text: 'Practice question C · How many buttons does the practice remote have?', answer: 'Seventeen' },
];

function practiceQuestion(id: string): FishyQuestion | null {
  const p = PRACTICE_QUESTIONS.find((q) => q.id === id);
  return p ? { kind: 'practice', drawId: p.id, text: p.text, dir: 'ltr', language: 'en', textAr: null, answer: p.answer, answerAr: null, writer: null } : null;
}

const QUESTION_TYPES = ['question'];
export const PERSONAL_MAX = { question: 200, answer: 120 } as const;

// ───────────────────────────────────────────────────────────── scoring (exact, decisions.md §9)

/**
 * Round points. Guesser: +1 per Red Herring removed, +1 bonus when every Herring is removed; removing the
 * Kipper → 0 for the round. Red Herrings: removed → 0; still standing → +1 per fish removed (incl. the
 * Kipper). Kipper: removed → +1 per fish still standing; never removed → 0. Applies when the Guesser stops too.
 */
export function scoreRound(guesser: string, roles: Record<string, FishRole>, removed: readonly string[]): { points: Record<string, number>; outcome: RoundOutcome } {
  const fish = Object.keys(roles);
  const herrings = fish.filter((f) => roles[f] === 'herring');
  const kipper = fish.find((f) => roles[f] === 'kipper')!;
  const kipperRemoved = removed.includes(kipper);
  const herringsRemoved = herrings.filter((h) => removed.includes(h)).length;
  const allHerrings = herrings.length > 0 && herringsRemoved === herrings.length;
  const removedCount = removed.length;
  const standing = fish.filter((f) => !removed.includes(f));
  const points: Record<string, number> = {};
  points[guesser] = kipperRemoved ? 0 : herringsRemoved + (allHerrings ? 1 : 0);
  for (const h of herrings) points[h] = removed.includes(h) ? 0 : removedCount;
  points[kipper] = kipperRemoved ? standing.length : 0;
  return { points, outcome: kipperRemoved ? 'kipperCaught' : allHerrings ? 'allHerrings' : 'stopped' };
}

/** After every regular round: the single highest total wins; a tie at the top → the tied players. */
export function topScorers(players: readonly string[], scores: Readonly<Record<string, number>>): string[] {
  const best = Math.max(...players.map((p) => scores[p] ?? 0));
  return players.filter((p) => (scores[p] ?? 0) === best);
}

// ───────────────────────────────────────────────────────────── helpers

/** Join order starting from the rotating starter, participants only. */
function guesserOrder(joinOrder: readonly string[], players: readonly string[], starter: string): string[] {
  const inGame = joinOrder.filter((p) => players.includes(p));
  for (const p of players) if (!inGame.includes(p)) inGame.push(p);
  const i = Math.max(0, inGame.indexOf(starter));
  return [...inGame.slice(i), ...inGame.slice(0, i)];
}

function questionFromDraw(deck: DeckState, drawId: string): FishyQuestion | null {
  const rec = deck.draws[drawId];
  if (!rec || !rec.secrets.answer) return null;
  return { kind: 'card', drawId, text: rec.display.text ?? '', dir: rec.display.dir, language: rec.display.language, textAr: rec.display.translationAr?.text ?? null, answer: rec.secrets.answer, answerAr: rec.secrets.answerAr ?? null, writer: null };
}

function cleanRound(s: FishyState): FishyState {
  return { ...s, special: null, offers: [], writer: null, question: null, roles: {}, fish: [], spoken: [], speaker: null, removed: [], outcome: null, roundPoints: null, picks: {} };
}

/** Private options for the Guesser(s): N random questions unseen by every current Guesser; fewer when fewer remain. */
function drawOptions(s: FishyState, ctx: GameContext, count: number): { deck: DeckState | null; offers: string[] } {
  // practice: always the same three synthetic questions (the option-count setting is ignored; nothing is drawn)
  if (s.practice) return { deck: s.deck, offers: PRACTICE_QUESTIONS.map((q) => q.id) };
  if (!ctx.content || !s.deck) return { deck: s.deck, offers: [] };
  let deck = s.deck;
  for (const id of s.offers) deck = releaseDraw(deck, id) ?? deck;
  for (let n = count; n >= 1; n -= 1) {
    const r = drawCards(ctx.content, deck, { cardTypes: QUESTION_TYPES, count: n, turnPlayer: s.guessers[0], unseenBy: [...s.guessers] }, ctx.rng);
    if (r.ok) return { deck: r.state, offers: r.draws.map((d) => d.drawId) };
  }
  return { deck, offers: [] };
}

const extraOf = (s: FishyState) => s.extraRotations ?? (s.extraRotation ? 1 : 0);
const targetMode = (s: FishyState) => s.lengthMode === 'target';

/** Planned regular turns: everyone × (scheduled rotations + extra rotations). Target mode schedules one rotation at a time. */
function totalTurns(s: FishyState): number {
  return s.order.length * ((targetMode(s) ? 1 : (s.rotations ?? 1)) + extraOf(s));
}

/** SF-3 special round: the one non-tied player guesses; every other player (= the tied players) is a fish. */
function startSpecialRound(s: FishyState, guesser: string, tied: readonly string[], ctx: GameContext, skips = 0): FishyState {
  const base: FishyState = { ...cleanRound(s), stage: 'choosing', guessers: [guesser], special: [...tied], tiebreak: false, round: totalTurns(s) + 1, skips, scoreCheck: false };
  const { deck, offers } = drawOptions(base, ctx, base.optionCount);
  return { ...base, deck, offers };
}

/** SF-3 winners: the tied players still here with the most points earned in the special round (equal → shared). */
function specialWinners(s: FishyState): string[] {
  const here = (s.special ?? []).filter((p) => s.players.includes(p));
  const pts = (p: string) => s.roundPoints?.[p] ?? 0;
  const best = Math.max(...here.map(pts));
  return here.filter((p) => pts(p) === best);
}

function guesserAt(s: FishyState, turn: number): string {
  return s.order[turn % s.order.length]!;
}

/** Periodic standings: 'half' = after floor(total / 2) rounds (owner 2026-12-13); target mode → halfway through each rotation. */
function halfwayDue(s: FishyState, done: number): boolean {
  const every = s.scoreEvery ?? 'half';
  if (targetMode(s) && every === 'half') return checkpointDue(every, done % s.order.length || s.order.length, s.order.length);
  return checkpointDue(every, done, totalTurns(s));
}

function startRegularRound(s: FishyState, turn: number, ctx: GameContext): FishyState {
  const guesser = guesserAt(s, turn);
  const base: FishyState = { ...cleanRound(s), stage: 'choosing', turn, round: turn + 1, skips: 0, guessers: [guesser], tiebreak: false, scoreCheck: false };
  const { deck, offers } = drawOptions(base, ctx, base.optionCount);
  return { ...base, deck, offers };
}

/** The next Guesser still in the game after `turn` (players who left are skipped). */
function nextTurn(s: FishyState, from: number): number | null {
  for (let t = from + 1; t < totalTurns(s); t += 1) if (s.players.includes(guesserAt(s, t))) return t;
  return null;
}

/** Deals the fish (server-side random): 1 Kipper + Red Herrings among the non-Guessers. */
function dealFish(s: FishyState, ctx: GameContext): FishyState {
  const fishPlayers = s.players.filter((p) => !s.guessers.includes(p));
  const order = shuffle([...fishPlayers], ctx.rng);
  const kipper = order[Math.floor(ctx.rng.next() * order.length)]!;
  const roles: Record<string, FishRole> = Object.fromEntries(order.map((p) => [p, p === kipper ? 'kipper' : 'herring']));
  return { ...s, stage: 'thinking', roles, fish: order, spoken: [], speaker: null, removed: [] };
}

function useCardQuestion(s: FishyState, drawId: string, ctx: GameContext): FishyState | null {
  if (s.practice) {
    // practice: a tiebreak picks one of the three at random; nothing is marked Seen
    const id = PRACTICE_QUESTIONS.some((q) => q.id === drawId) ? drawId : PRACTICE_QUESTIONS[Math.floor(ctx.rng.next() * PRACTICE_QUESTIONS.length)]!.id;
    const q = practiceQuestion(id);
    return q ? dealFish({ ...s, offers: [], question: q }, ctx) : null;
  }
  if (!s.deck || !ctx.content) return null;
  const picked = pickDraw(ctx.content, s.deck, drawId);
  if (!picked) return null;
  // Seen: only the picked question, for everyone playing (strict; persistence rules in ContentHistoryService)
  const seen = markSeen(picked, drawId, s.players) ?? picked;
  const q = questionFromDraw(seen, drawId);
  if (!q) return null;
  return dealFish({ ...s, deck: seen, offers: [], question: q }, ctx);
}

function personalIssue(payload: unknown): string | null {
  const p = (payload ?? {}) as { question?: unknown; answer?: unknown };
  if (typeof p.question !== 'string' || typeof p.answer !== 'string') return 'shape';
  const q = p.question.trim();
  const a = p.answer.trim();
  if (q.length < 3 || q.length > PERSONAL_MAX.question || a.length < 1 || a.length > PERSONAL_MAX.answer) return 'length';
  return null;
}

/** Random writer for a Personal question: a player in the round who is not a Guesser. */
function pickWriter(s: FishyState, ctx: GameContext): string | null {
  const pool = s.players.filter((p) => !s.guessers.includes(p));
  return pool.length ? pool[Math.floor(ctx.rng.next() * pool.length)]! : null;
}

function finishRound(s: FishyState, outcome: RoundOutcome): { state: FishyState; awards: Record<string, number> } {
  const guesser = s.guessers[0]!;
  const id = `r${s.round}`;
  if (s.completed.includes(id)) return { state: s, awards: {} }; // a round completes exactly once
  const { points } = scoreRound(guesser, s.roles, s.removed);
  const q = s.question!;
  const special = !!s.special;
  const log: RoundLog = { id, round: s.round, tiebreak: special, guessers: [guesser], kipper: Object.keys(s.roles).find((p) => s.roles[p] === 'kipper')!, outcome, removed: [...s.removed], points, question: { text: q.text, dir: q.dir, personal: q.kind === 'personal' }, answer: q.answer };
  // SF-3: the special round is scored with the ordinary rules, but (like the existing tiebreaker) its points only decide
  // the tie among the tied players — they are not added to the game totals
  return { state: { ...s, stage: 'result', outcome, roundPoints: points, log: [...s.log, log], completed: [...s.completed, id], speaker: null }, awards: special ? {} : points };
}

/** After the last regular round: single top scorer wins; a tie → tiebreaker (or, if it cannot run, a shared win). */
/** After a completed regular round: the next Guesser, or (after the last one) the winner / tiebreak. */
function afterRound(s: FishyState, ctx: GameContext): FishyState {
  const t = nextTurn(s, s.turn);
  return t === null ? afterLastRound(s, ctx) : startRegularRound(s, t, ctx);
}

function afterLastRound(s: FishyState, ctx: GameContext): FishyState {
  const scores = ctx.scores ?? {};
  const top = topScorers(s.players, scores);
  const best = top.length ? (scores[top[0]!] ?? 0) : 0;
  // one more complete Guesser rotation, cumulative scores kept, equal turns for everyone still playing
  const another = (): FishyState | null => {
    const before = totalTurns(s);
    const ext: FishyState = { ...s, special: null, extraRotations: extraOf(s) + 1, extraRotation: false };
    const t = nextTurn(ext, before - 1);
    return t === null ? null : startRegularRound(ext, t, ctx);
  };
  // SF-4 target mode: checked only here (a rotation just ended) — nobody has reached it → another rotation
  if (targetMode(s) && best < (s.target ?? 10)) {
    const n = another();
    if (n) return n;
  }
  if (top.length <= 1) return { ...s, winners: top };
  // SF-1/SF-2 (owner 2026-12-13): everyone tied → another complete rotation, REPEATED while everyone stays tied
  // (the host may end early with the shared End game control)
  if (top.length === s.players.length && s.players.length >= 3) {
    const n = another();
    if (n) return n;
  }
  // SF-3 (owner 2026-12-13): exactly one non-tied player → they are the Guesser of one normal round; the tied players
  // are the fish (random Kipper, the rest Red Herrings); the tied player(s) earning the most in it win
  const nonTied = s.players.filter((p) => !top.includes(p));
  if (nonTied.length === 1 && top.length >= 2) return startSpecialRound(s, nonTied[0]!, top, ctx);
  const fishCount = s.players.filter((p) => !top.includes(p)).length;
  // Owner-review default: a tiebreaker needs a Kipper and at least one Herring among the non-tied players;
  // otherwise all tied players share the win (the approved "all right / all wrong → all win" outcome).
  if (fishCount < 2) return { ...s, winners: top, tiebreak: true };
  const base: FishyState = { ...cleanRound(s), stage: 'choosing', guessers: top, tiebreak: true, round: totalTurns(s) + 1, skips: 0, scoreCheck: false };
  const { deck, offers } = drawOptions(base, ctx, 1);
  if (base.practice) {
    const st = useCardQuestion(base, '', ctx); // a random practice question
    if (st) return st;
  }
  if (offers[0] && deck) {
    const st = useCardQuestion({ ...base, deck, offers }, offers[0], ctx);
    if (st) return st;
  }
  // no factual question unseen by every tied player → a random non-tied player writes a Personal one
  const writer = pickWriter(base, ctx);
  return writer ? { ...base, deck, offers: [], stage: 'writing', writer } : { ...s, winners: top };
}

// ───────────────────────────────────────────────────────────── module

export const fishyGame: GameModule<FishyState> = {
  key: 'fishy',
  /** Live timer editing (2026-12-14): setting → the state field the phases read (applies from the next phase). */
  timerFields: { thinkSeconds: 'thinkTimer', writeSeconds: 'writeTimer' },
  settingsSpec: FISHY_SETTINGS,
  minPlayers: MIN_PLAYERS.fishy,
  adaptiveDefaults: (n) => ({ rotations: fishyRotationsFor(n) }),

  setup(ctx) {
    const players = [...ctx.players];
    const starter = ctx.starter && players.includes(ctx.starter) ? ctx.starter : players[0]!;
    const order = guesserOrder(ctx.joinOrder, players, starter);
    return {
      stage: 'intro',
      round: 0,
      skips: 0,
      players,
      joinOrder: [...ctx.joinOrder],
      starter,
      order,
      turn: 0,
      guessers: [order[0]!],
      thinkTimer: secondsToTimer(ctx.settings.thinkSeconds ?? 15),
      writeTimer: secondsToTimer(ctx.settings.writeSeconds ?? 30),
      optionCount: Number(ctx.settings.options ?? 2),
      showExample: ctx.settings.showExample !== false,
      // practice only in a Test Night (the runner also refuses it in a Real Night before setup)
      practice: ctx.settings.practice === true && ctx.isTest === true,
      rotations: Math.min(2, Math.max(1, Number(ctx.settings.rotations ?? 1))),
      extraRotations: 0,
      lengthMode: ctx.settings.lengthMode === 'target' ? 'target' : 'rotations',
      target: Math.min(20, Math.max(6, Number(ctx.settings.targetScore ?? 10))),
      special: null,
      scoreEvery: String(ctx.settings.scoreboardEvery ?? 'half'),
      scoreMs: Number(ctx.settings.scoreboardSeconds ?? 10) * 1000,
      scoreCheck: false,
      deck: ctx.content ? newDeckState() : null,
      offers: [],
      writer: null,
      question: null,
      roles: {},
      fish: [],
      spoken: [],
      speaker: null,
      removed: [],
      outcome: null,
      roundPoints: null,
      log: [],
      completed: [],
      tiebreak: false,
      picks: {},
      winners: null,
    };
  },

  checkSetup(ctx) {
    // a Guesser + a Kipper + at least one Red Herring (owner-review default: minimum 3 players)
    // (no content check: the Personal option is always available, so a round can always be played)
    if (ctx.players.length < MIN_PLAYERS.fishy) return 'notAllowed'; // owner 2026-12-13: minimum 4
    return null;
  },

  phase(s): PhaseInfo {
    const id = `r${s.round}.${s.skips}:${s.stage}`;
    const lead = s.guessers[0] ?? s.starter;
    switch (s.stage) {
      case 'intro':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: lead, roleHolder: lead };
      case 'choosing':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: lead };
      case 'writing':
        // design.md Topic 6: +30 s in Personal writing
        return { id, submitters: s.writer ? [s.writer] : [], timer: s.writeTimer, addTimeAllowed: true, anonymous: false, nextBy: null, roleHolder: s.writer ?? lead };
      case 'thinking':
        // +30 s in Thinking; with No limit the Guesser starts the answers (design.md: "or the role holder taps")
        return { id, submitters: [], timer: s.thinkTimer, addTimeAllowed: true, anonymous: false, nextBy: s.thinkTimer === 'noLimit' ? lead : null, roleHolder: lead };
      case 'answers':
      case 'removing':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: lead };
      case 'picking':
        return { id, submitters: [...s.guessers], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: lead };
      case 'result':
      case 'tiebreakResult':
        // design.md Topic 5: THIS round's Guesser (current role holder) taps Next
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: lead, roleHolder: lead };
      case 'scoreboard':
        // periodic standings (owner 2026-12-13): advance by themselves; the Guesser may Continue sooner
        return { id, submitters: [], timer: s.scoreMs ?? 10_000, addTimeAllowed: false, anonymous: false, nextBy: lead, roleHolder: lead };
    }
  },

  validateSubmission(s, playerId, payload) {
    if (s.stage === 'writing') {
      if (playerId !== s.writer) return 'notYourTurn';
      return personalIssue(payload) ? 'invalidPayload' : null;
    }
    if (s.stage === 'picking') {
      if (!s.guessers.includes(playerId)) return 'notYourTurn';
      const k = (payload as { kipper?: unknown } | null)?.kipper;
      return typeof k === 'string' && s.fish.includes(k) ? null : 'invalidPayload';
    }
    return 'wrongPhase';
  },

  onPhaseEnd(s, input, ctx) {
    if (s.stage === 'scoreboard') return { ok: true, state: afterRound(s, ctx) };
    if (s.stage === 'writing') {
      const entry = input.entries.find((e) => e.playerId === s.writer);
      // Owner-review default (like CAH / Herd write timers): nothing usable when the timer ends → back to the options
      if (!entry || personalIssue(entry.payload)) {
        if (s.tiebreak) return { ok: true, state: { ...s, winners: [...s.guessers] } };
        // back to the Guesser's options: fresh options (the earlier ones were released when Personal was chosen)
        const back: FishyState = { ...s, stage: 'choosing', writer: null };
        return { ok: true, state: { ...back, ...drawOptions(back, ctx, back.optionCount) } };
      }
      const p = entry.payload as { question: string; answer: string };
      const qt = p.question.trim();
      const q: FishyQuestion = { kind: 'personal', drawId: null, text: qt, ...detect(qt), textAr: null, answer: p.answer.trim(), answerAr: null, writer: s.writer };
      return { ok: true, state: dealFish({ ...s, question: q }, ctx) };
    }
    if (s.stage === 'thinking') return { ok: true, state: { ...s, stage: 'answers' } };
    if (s.stage === 'picking') {
      const kipper = Object.keys(s.roles).find((p) => s.roles[p] === 'kipper')!;
      const picks = Object.fromEntries(input.entries.map((e) => [e.playerId, (e.payload as { kipper: string }).kipper]));
      const right = s.guessers.filter((g) => picks[g] === kipper);
      const winners = right.length === 0 || right.length === s.guessers.length ? [...s.guessers] : right;
      const q = s.question!;
      const log: RoundLog = { id: 'tiebreak', round: s.round, tiebreak: true, guessers: [...s.guessers], kipper, outcome: 'tiebreak', removed: [], points: {}, question: { text: q.text, dir: q.dir, personal: q.kind === 'personal' }, answer: q.answer };
      void winners; // decided when the lead taps Next after the reveal (onNext)
      return { ok: true, state: { ...s, stage: 'tiebreakResult', picks, log: [...s.log, log] } };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  onNext(s, ctx) {
    if (s.stage === 'intro') return { ok: true, state: startRegularRound(s, 0, ctx) };
    if (s.stage === 'thinking' && s.thinkTimer === 'noLimit') return { ok: true, state: { ...s, stage: 'answers' } };
    // Next round (owner 2026-12-13): ONE tap — the next Guesser, or first the periodic standings when due
    if (s.stage === 'result' && s.special) {
      const winners = specialWinners(s);
      return { ok: true, state: winners.length ? { ...s, winners } : afterLastRound(cleanRound(s), ctx) };
    }
    if (s.stage === 'result') {
      const done = s.log.filter((l) => !l.tiebreak).length;
      if (halfwayDue(s, done)) return { ok: true, state: { ...s, stage: 'scoreboard', scoreCheck: false } };
      return { ok: true, state: afterRound({ ...s, scoreCheck: false }, ctx) };
    }
    if (s.stage === 'scoreboard') return { ok: true, state: afterRound(s, ctx) };
    if (s.stage === 'tiebreakResult') {
      const kipper = Object.keys(s.roles).find((p) => s.roles[p] === 'kipper')!;
      const right = s.guessers.filter((g) => s.picks[g] === kipper);
      return { ok: true, state: { ...s, winners: right.length === 0 || right.length === s.guessers.length ? [...s.guessers] : right } };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  handleAction(s, playerId, action, ctx) {
    const open = scoreCheckAction(action);
    if (open !== null) {
      // Score Check: this round's Guesser, on the completed regular result only; view-only (no phase change)
      if (s.stage !== 'result' || s.tiebreak || s.special) return { ok: false, code: 'wrongPhase' };
      if (playerId !== s.guessers[0]) return { ok: false, code: 'notYourTurn' };
      return { ok: true, state: { ...s, scoreCheck: open } };
    }
    const a = (action ?? {}) as { type?: string; drawId?: unknown; player?: unknown };
    const lead = s.guessers[0];
    if (s.stage === 'choosing') {
      if (!s.guessers.includes(playerId) || playerId !== lead) return { ok: false, code: 'notYourTurn' };
      if (a.type === 'personal') {
        const writer = pickWriter(s, ctx);
        if (!writer) return { ok: false, code: 'notAllowed' };
        let deck = s.deck;
        if (!s.practice) for (const id of s.offers) deck = deck ? (releaseDraw(deck, id) ?? deck) : deck; // unselected options stay unseen
        return { ok: true, state: { ...s, deck, offers: [], stage: 'writing', writer } };
      }
      if (a.type === 'pick' && typeof a.drawId === 'string' && (s.practice ? PRACTICE_QUESTIONS.some((q) => q.id === a.drawId) : s.offers.includes(a.drawId))) {
        const st = useCardQuestion(s, a.drawId, ctx);
        return st ? { ok: true, state: st } : { ok: false, code: 'stalePhase' };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    if (s.stage === 'answers') {
      if (playerId !== lead) return { ok: false, code: 'notYourTurn' };
      if (a.type === 'speak') {
        const p = typeof a.player === 'string' ? a.player : '';
        if (!s.fish.includes(p) || s.spoken.includes(p)) return { ok: false, code: 'invalidPayload' };
        return { ok: true, state: { ...s, speaker: p, spoken: [...s.spoken, p] } };
      }
      if (a.type === 'startRemoving') {
        // everyone says their answer first (decisions.md §9 step 5: "after all answers")
        if (s.fish.some((f) => !s.spoken.includes(f))) return { ok: false, code: 'wrongPhase' };
        return { ok: true, state: { ...s, stage: s.tiebreak ? 'picking' : 'removing', speaker: null } };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    if (s.stage === 'removing') {
      if (playerId !== lead) return { ok: false, code: 'notYourTurn' };
      if (a.type === 'stop') {
        const r = finishRound(s, 'stopped');
        return { ok: true, state: r.state, awards: r.awards };
      }
      if (a.type === 'remove') {
        const p = typeof a.player === 'string' ? a.player : '';
        if (!s.fish.includes(p) || s.removed.includes(p)) return { ok: false, code: 'invalidPayload' }; // no duplicate removal
        const next: FishyState = { ...s, removed: [...s.removed, p] };
        if (s.roles[p] === 'kipper') {
          const r = finishRound(next, 'kipperCaught');
          return { ok: true, state: r.state, awards: r.awards };
        }
        const herrings = next.fish.filter((f) => next.roles[f] === 'herring');
        if (herrings.every((h) => next.removed.includes(h))) {
          const r = finishRound(next, 'allHerrings');
          return { ok: true, state: r.state, awards: r.awards };
        }
        return { ok: true, state: next };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    if (mode === 'timeoutRules') {
      // a missing writer's timer plays out (→ back to the options); a missing fish keeps their role
      return s;
    }
    const players = s.players.filter((p) => p !== playerId);
    let next: FishyState = { ...s, players, guessers: s.guessers.filter((g) => g !== playerId) };
    if (!players.length) return next;
    const roundLive = ['writing', 'thinking', 'answers', 'removing', 'picking'].includes(s.stage);
    // a removed tied Guesser: the tiebreaker continues with the others (or ends if one is left)
    if (s.tiebreak && s.guessers.includes(playerId)) {
      if (next.guessers.length <= 1) return { ...next, winners: next.guessers.length ? next.guessers : [] };
      return next;
    }
    if (s.guessers.includes(playerId) && !s.tiebreak) {
      // Owner-review default: the Guesser left → their unfinished round is thrown away (nobody scores) and the
      // next Guesser in the order plays; a finished round just moves on when Next is tapped.
      if (['result', 'scoreboard'].includes(s.stage)) return { ...next, scoreCheck: false, guessers: [nextGuesserAfter(s, playerId) ?? players[0]!] };
      const t = nextTurn(next, s.turn);
      return t === null ? afterLastRound(cleanRound(next), ctx) : startRegularRound(next, t, ctx);
    }
    if (s.writer === playerId && s.stage === 'writing') {
      if (s.tiebreak) {
        const w = pickWriter(next, ctx);
        return w ? { ...next, writer: w, skips: s.skips + 1 } : { ...next, winners: [...s.guessers] };
      }
      return { ...next, stage: 'choosing', writer: null, skips: s.skips + 1 };
    }
    if (roundLive && s.fish.includes(playerId)) {
      const roles = { ...s.roles };
      const wasKipper = roles[playerId] === 'kipper';
      delete roles[playerId];
      const fish = s.fish.filter((f) => f !== playerId);
      // Owner-review default: the Kipper left → the round restarts for the same Guesser (fresh options); a Herring
      // just leaves the round (too few fish left → restart as well).
      if (wasKipper || fish.length < 2) {
        if (s.tiebreak || s.special) return afterLastRound(cleanRound(next), ctx);
        return startRegularRound({ ...next, skips: s.skips + 1 }, s.turn, ctx);
      }
      next = { ...next, roles, fish, spoken: s.spoken.filter((p) => p !== playerId), removed: s.removed.filter((p) => p !== playerId), speaker: s.speaker === playerId ? null : s.speaker };
      // removing the last remaining Herring this way ends nothing by itself; the Guesser continues
    }
    return next;
  },

  skipRound(s, ctx) {
    // ⚙️ Skip round (shared rule): an UNFINISHED round is thrown away — nobody scores — and the SAME Guesser
    // gets fresh options (a picked question stays Seen). A completed round (result / scoreboard) is never
    // replayed: Skip moves on to the next Guesser exactly once.
    if (s.tiebreak) return s.stage === 'tiebreakResult' ? s : afterLastRound(cleanRound(s), ctx);
    // SF-3 special round: an unfinished one restarts (same Guesser, fresh options); a finished one decides the tie
    if (s.special) {
      if (s.stage === 'result') {
        const winners = specialWinners(s);
        return winners.length ? { ...s, winners } : afterLastRound(cleanRound(s), ctx);
      }
      return startSpecialRound(s, s.guessers[0]!, s.special, ctx, s.skips + 1);
    }
    if (s.stage === 'intro') return startRegularRound(s, 0, ctx);
    if (s.stage === 'result' || s.stage === 'scoreboard') return afterRound({ ...s, scoreCheck: false }, ctx);
    return startRegularRound({ ...s, skips: s.skips + 1 }, s.turn, ctx);
  },

  deck: (s) => s.deck,
  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],
  checkWinner(s) {
    return s.winners && s.winners.length ? { kind: 'winners', winners: [...s.winners] } : { kind: 'none' };
  },

  projectorView(s, scores) {
    const reveal = s.stage === 'result' || s.stage === 'tiebreakResult';
    const showQuestion = s.question && ['thinking', 'answers', 'removing', 'result', 'picking', 'tiebreakResult'].includes(s.stage);
    return {
      fishy: true,
      stage: s.stage,
      round: s.round,
      rounds: totalTurns(s),
      rotations: s.rotations ?? 1,
      extraRotation: extraOf(s) > 0,
      extraRotations: extraOf(s),
      lengthMode: s.lengthMode ?? 'rotations',
      target: s.target ?? 10,
      special: s.special ?? null,
      scoreCheck: s.scoreCheck && s.stage === 'result' ? standings(s.players, scores) : null,
      scoreEvery: s.scoreEvery ?? 'half',
      order: s.order,
      turn: s.turn,
      guessers: s.guessers,
      writer: s.stage === 'writing' ? s.writer : null,
      players: s.players,
      tiebreak: s.tiebreak,
      settings: { showExample: s.showExample, options: s.optionCount, practice: !!s.practice },
      question: showQuestion ? { text: s.question!.text, dir: s.question!.dir, personal: s.question!.kind === 'personal', practice: s.question!.kind === 'practice' } : null,
      // fish bubbles: removed ones show their role (popped); the rest stay secret until the reveal
      fish: s.fish.map((p) => ({ id: p, spoken: s.spoken.includes(p), removed: s.removed.includes(p), role: reveal || s.removed.includes(p) ? s.roles[p] : null })),
      speaker: s.stage === 'answers' ? s.speaker : null,
      runningPoints: s.stage === 'removing' && s.guessers[0] ? scoreRound(s.guessers[0], s.roles, s.removed).points[s.guessers[0]] : null,
      // the real answer is public only at the reveal
      answer: reveal && s.question ? s.question.answer : null,
      outcome: s.stage === 'result' ? s.outcome : null,
      roundPoints: s.stage === 'result' ? s.roundPoints : null,
      picks: s.stage === 'tiebreakResult' ? s.picks : null,
      nextGuesser: s.special ? null : s.stage === 'scoreboard' || s.stage === 'result' ? (nextTurn(s, s.turn) === null ? null : guesserAt(s, nextTurn(s, s.turn)!)) : null,
      scores,
      finalScores: scores,
    };
  },

  playerView(s, me) {
    const isGuesser = s.guessers.includes(me);
    const role = s.roles[me] ?? null;
    const isFish = !!role;
    const reveal = s.stage === 'result' || s.stage === 'tiebreakResult';
    const deck = s.deck;
    const q = s.question;
    const showQuestion = q && ['thinking', 'answers', 'removing', 'result', 'picking', 'tiebreakResult'].includes(s.stage);
    return {
      fishy: true,
      stage: s.stage,
      round: s.round,
      rounds: totalTurns(s),
      order: s.order,
      guessers: s.guessers,
      isGuesser,
      canScoreCheck: s.stage === 'result' && !s.tiebreak && !s.special && s.guessers[0] === me,
      scoreCheckOpen: !!s.scoreCheck && s.stage === 'result',
      isLead: s.guessers[0] === me,
      isWriter: s.writer === me && s.stage === 'writing',
      writer: s.stage === 'writing' ? s.writer : null,
      players: s.players,
      special: s.special ?? null,
      lengthMode: s.lengthMode ?? 'rotations',
      target: s.target ?? 10,
      tiebreak: s.tiebreak,
      settings: { showExample: s.showExample, options: s.optionCount, practice: !!s.practice },
      // the Guesser's private options (never the answers)
      options:
        isGuesser && s.guessers[0] === me && s.stage === 'choosing' && s.practice
          ? PRACTICE_QUESTIONS.map((p) => ({ drawId: p.id, text: p.text, dir: 'ltr' as const, textAr: null }))
          : isGuesser && s.guessers[0] === me && s.stage === 'choosing' && deck
          ? s.offers.map((id) => deck.draws[id]).filter(Boolean).map((r) => ({ drawId: r!.drawId, text: r!.display.text ?? '', dir: r!.display.dir, textAr: r!.display.translationAr?.text ?? null }))
          : [],
      question: showQuestion ? { text: q!.text, dir: q!.dir, textAr: q!.textAr, personal: q!.kind === 'personal', practice: q!.kind === 'practice' } : null,
      // own secret role only; the real answer only for the Kipper and the Red Herrings (decisions.md §9, 2026-12-06)
      role,
      answer: (isFish && !isGuesser && q) || (reveal && q) ? q!.answer : null,
      answerAr: (isFish && !isGuesser && q) || (reveal && q) ? q!.answerAr : null,
      fish: s.fish.map((p) => ({ id: p, spoken: s.spoken.includes(p), removed: s.removed.includes(p), role: reveal || s.removed.includes(p) ? s.roles[p] : null })),
      speaker: s.stage === 'answers' ? s.speaker : null,
      myStatus: isFish ? (s.removed.includes(me) ? 'caught' : 'swimming') : null,
      runningPoints: s.stage === 'removing' && isGuesser ? scoreRound(s.guessers[0]!, s.roles, s.removed).points[s.guessers[0]!] : null,
      myPick: s.picks[me] ?? null,
      picks: s.stage === 'tiebreakResult' ? s.picks : null,
      outcome: s.stage === 'result' ? s.outcome : null,
      roundPoints: s.stage === 'result' ? s.roundPoints : null,
      nextGuesser: s.stage === 'scoreboard' || s.stage === 'result' ? (nextTurn(s, s.turn) === null ? null : guesserAt(s, nextTurn(s, s.turn)!)) : null,
      // own rounds (winner summary): role, outcome, points — question + answer are public after each reveal
      myRounds: s.log
        .filter((l) => !l.tiebreak && (l.guessers.includes(me) || me in l.points))
        .map((l) => ({ id: l.id, round: l.round, role: l.guessers.includes(me) ? 'guesser' : l.kipper === me ? 'kipper' : 'herring', outcome: l.outcome, caught: l.removed.includes(me), points: l.points[me] ?? 0, question: l.question, answer: l.answer })),
    };
  },
};

function nextGuesserAfter(s: FishyState, left: string): string | null {
  for (let t = s.turn + 1; t < totalTurns(s); t += 1) {
    const g = guesserAt(s, t);
    if (s.players.includes(g) && g !== left) return g;
  }
  return null;
}
