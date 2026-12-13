import type { Language } from '@board-batikh/shared';
import type { GameContext, GameModule, PhaseInfo, SetupContext } from '../../engine';
import { secondsToTimer, shuffle } from '../../engine';
import { countDrawable, drawCards, markAsked, newDeckState, pickDraw, releaseDraw } from '../../selection/deck';
import type { DeckState } from '../../selection/types';
import { detect } from '../cah/cah-rules';
import { withPlayIds } from '../judge/plays';
import { checkpointDue, scoreboardSettings, scoreCheckAction, standings } from '../shared/score-check';
import { MIN_PLAYERS } from '../shared/adaptive';

/**
 * ENOUGH ABOUT YOU (decisions.md §13; design.md Topics 5–6; ux-ui.md "Enough About You"; motion.md).
 *
 * Regular rounds: every participant is the subject once, in join order from the night's rotating starter.
 * A random eligible question about the subject ({player} = the subject; strict Asked + same-night rule) →
 * writing (the subject writes the TRUTH, everyone else a FAKE; anonymous; +30 s) → voting (server shuffle,
 * stable random answer ids; everyone except the subject; never your own answer; no +30 s) → reveal (votes,
 * fake authors, the truth; points awarded exactly once) → scoreboard ("Suspect rankings") → next subject.
 *
 * Finale — Two Truths One Lie: everyone writes 2 truths + 1 lie and marks the lie (untimed by default; private
 * 💡 Help topics). Style A (quick): one set at a time, each voter's phone shows the 3 statements in its own
 * random order, the projector shows NO statements; reveal after each set. Style B: A + a synchronized
 * discussion browser (any phone). Style C (presenting): the presenter's statements on the projector while they
 * talk (Done early, no +30 s), then voting; reveal after each presenter or after everyone (setting).
 *
 * Tiebreaker — "Would I Lie to You?": tied players write 1 truth + 1 lie on a topic (untimed, Help); the server
 * picks one story each (only its teller knows which and whether it is true); stories told with Done; every
 * non-tied player votes True / Lie on each; most people fooled wins; equal → shared win (no sudden death).
 *
 * Scoring (flat): guesser finds the truth +2 · fake writer +1 per person fooled · subject +1 per person who found
 * the truth. Finale: lie found +2 · wrong 0 · writer +1 per person fooled.
 */

export type EayStage =
  | 'intro'
  | 'writing'
  | 'voting'
  | 'reveal'
  | 'scoreboard'
  | 'finaleWrite'
  | 'finalePresent'
  | 'finaleVote'
  | 'finaleReveal'
  | 'discussion'
  | 'tbWrite'
  | 'tbStory'
  | 'tbVote'
  | 'tbReveal';

export type FinaleStyle = 'quick' | 'discussion' | 'presenting';
export type RevealTiming = 'afterEach' | 'afterEveryone';

export interface EayQuestion {
  drawId: string;
  text: string;
  dir: 'ltr' | 'rtl';
  language: Language | null;
  textAr: string | null;
}

export interface EayAnswer {
  id: string;
  author: string;
  text: string;
  dir: 'ltr' | 'rtl';
  truth: boolean;
}

export interface Statement {
  id: string;
  text: string;
  dir: 'ltr' | 'rtl';
  lie: boolean;
}

export interface FinaleSet {
  author: string;
  /** In the author's written order (the lie is marked only on the server until the reveal). */
  statements: Statement[];
  /** Each voter's own random order of the 3 statement ids (set when the set's vote starts). */
  orders: Record<string, string[]>;
  /** voter → statement id. */
  votes: Record<string, string>;
  voted: boolean;
  revealed: boolean;
  points: Record<string, number> | null;
}

export interface TbStory {
  topic: string;
  topicDir: 'ltr' | 'rtl';
  truth: string;
  lie: string;
  /** Server's random pick — secret to everyone but the teller until the reveal. */
  picked: 'truth' | 'lie';
}

export interface HelpSlot {
  drawId: string | null;
  text: string;
  dir: 'ltr' | 'rtl';
  textAr: string | null;
}

export interface RoundLog {
  id: string;
  round: number;
  subject: string;
  question: { text: string; dir: 'ltr' | 'rtl' };
  truth: string;
  answers: { author: string; text: string; truth: boolean; voters: string[] }[];
  points: Record<string, number>;
}

export interface EayState {
  stage: EayStage;
  /** Periodic scoreboard + Score Check overlay (owner 2026-12-13); optional for older saves. */
  scoreEvery?: string;
  scoreMs?: number;
  scoreCheck?: boolean;
  round: number;
  skips: number;
  players: string[];
  joinOrder: string[];
  starter: string;
  order: string[];
  turn: number;
  subject: string | null;
  writeTimer: number | 'noLimit';
  voteTimer: number | 'noLimit';
  finaleWriteTimer: number | 'noLimit';
  finaleVoteTimer: number | 'noLimit';
  presentTimer: number | 'noLimit';
  tbVoteTimer: number | 'noLimit';
  finaleStyle: FinaleStyle;
  revealTiming: RevealTiming;
  showExample: boolean;
  deck: DeckState | null;
  exhausted: boolean;
  question: EayQuestion | null;
  answers: EayAnswer[];
  votes: Record<string, string>;
  roundPoints: Record<string, number> | null;
  log: RoundLog[];
  completed: string[];
  // finale
  sets: FinaleSet[];
  setIndex: number;
  /** Style C "after everyone": index of the set being revealed (sets are revealed one by one at the end). */
  deferred: boolean;
  page: number;
  help: Record<string, HelpSlot>;
  // tiebreaker
  tied: string[];
  stories: Record<string, TbStory>;
  tellerIndex: number;
  tbVotes: Record<string, Record<string, 'true' | 'lie'>>;
  winners: string[] | null;
}

/**
 * Defaults (decisions.md §13): writing 60 s · voting 20 s · finale writing no limit · finale style A · finale vote
 * 10 s per set · presenting 2 min · Style C reveal after everyone · tiebreaker vote 10 s per tied player. Ranges are
 * not written for Enough About You → owner-review defaults (flagged in decisions.md).
 */
export const EAY_SETTINGS = {
  writeSeconds: { kind: 'seconds', default: 60, min: 15, max: 180, allowNoLimit: true, label: 'Writing time', step: 15 },
  voteSeconds: { kind: 'seconds', default: 20, min: 5, max: 90, allowNoLimit: true, label: 'Voting time', step: 5 },
  finaleWriteSeconds: { kind: 'seconds', default: 'noLimit', min: 30, max: 600, allowNoLimit: true, label: 'Finale writing', step: 30 },
  finaleStyle: { kind: 'enum', default: 'quick', options: ['quick', 'discussion', 'presenting'] },
  finaleVoteSeconds: { kind: 'seconds', default: 10, min: 5, max: 60, allowNoLimit: true, label: 'Finale vote (per set)', step: 5 },
  presentSeconds: { kind: 'seconds', default: 120, min: 30, max: 300, allowNoLimit: true, label: 'Presenting time', step: 30 },
  revealTiming: { kind: 'enum', default: 'afterEveryone', options: ['afterEach', 'afterEveryone'] },
  tiebreakVoteSeconds: { kind: 'seconds', default: 10, min: 5, max: 60, allowNoLimit: true, label: 'Tiebreak vote (per tied player)', step: 5 },
  showExample: { kind: 'bool', default: true },
  // Score Check + periodic scoreboard (owner 2026-12-13): working default halfway through the subject rotation
  ...scoreboardSettings('half', true),
} as const;

export const EAY_MAX = { answer: 80, statement: 120, topic: 80, story: 200 } as const;
const QUESTION_TYPES = ['question'];
const HELP_TYPES = ['helpTopic'];

// ───────────────────────────────────────────────────────────── scoring (exact, decisions.md §13)

/** Regular round: guesser finds the truth +2 · fake writer +1 per person fooled · subject +1 per finder. */
export function scoreAnswers(subject: string, answers: readonly EayAnswer[], votes: Readonly<Record<string, string>>): Record<string, number> {
  const points: Record<string, number> = {};
  const add = (p: string, n: number) => (points[p] = (points[p] ?? 0) + n);
  const byId = new Map(answers.map((a) => [a.id, a]));
  for (const [voter, id] of Object.entries(votes)) {
    const a = byId.get(id);
    if (!a || voter === subject || a.author === voter) continue; // never the subject, never your own answer
    if (a.truth) {
      add(voter, 2);
      add(subject, 1);
    } else add(a.author, 1);
  }
  return points;
}

/** Finale set: the lie found +2 · picking a truth 0 · the writer +1 per person fooled. */
export function scoreSet(set: Pick<FinaleSet, 'author' | 'statements' | 'votes'>): Record<string, number> {
  const points: Record<string, number> = {};
  const add = (p: string, n: number) => (points[p] = (points[p] ?? 0) + n);
  const byId = new Map(set.statements.map((x) => [x.id, x]));
  for (const [voter, id] of Object.entries(set.votes)) {
    const st = byId.get(id);
    if (!st || voter === set.author) continue;
    if (st.lie) add(voter, 2);
    else add(set.author, 1);
  }
  return points;
}

/** Tiebreaker: how many voters each tied player fooled (voted True on a lie, or Lie on a truth). */
export function fooledCounts(tied: readonly string[], stories: Readonly<Record<string, TbStory>>, votes: Readonly<Record<string, Record<string, 'true' | 'lie'>>>): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(tied.map((t) => [t, 0]));
  for (const [voter, v] of Object.entries(votes)) {
    for (const t of tied) {
      const story = stories[t];
      if (!story || voter === t || !v[t]) continue;
      const fooled = story.picked === 'truth' ? v[t] === 'lie' : v[t] === 'true';
      if (fooled) out[t] = (out[t] ?? 0) + 1;
    }
  }
  return out;
}

export function topScorers(players: readonly string[], scores: Readonly<Record<string, number>>): string[] {
  if (!players.length) return [];
  const best = Math.max(...players.map((p) => scores[p] ?? 0));
  return players.filter((p) => (scores[p] ?? 0) === best);
}

// ───────────────────────────────────────────────────────────── helpers

function subjectOrder(joinOrder: readonly string[], players: readonly string[], starter: string): string[] {
  const inGame = joinOrder.filter((p) => players.includes(p));
  for (const p of players) if (!inGame.includes(p)) inGame.push(p);
  const i = Math.max(0, inGame.indexOf(starter));
  return [...inGame.slice(i), ...inGame.slice(0, i)];
}

function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function textOk(v: unknown, max: number): v is string {
  return typeof v === 'string' && clean(v).length >= 1 && clean(v).length <= max;
}

function onlyPlayers(points: Record<string, number>, players: readonly string[]): Record<string, number> {
  return Object.fromEntries(Object.entries(points).filter(([p, n]) => players.includes(p) && n !== 0));
}

function resetRound(s: EayState): EayState {
  return { ...s, question: null, answers: [], votes: {}, roundPoints: null, exhausted: false };
}

/** Draws a random eligible question about the subject: never asked about them, not shown tonight, {player} = them. */
function drawQuestion(s: EayState, subject: string, ctx: GameContext): { deck: DeckState | null; question: EayQuestion | null } {
  if (!ctx.content || !s.deck) return { deck: s.deck, question: null };
  const r = drawCards(ctx.content, s.deck, { cardTypes: QUESTION_TYPES, count: 1, turnPlayer: subject, subject, unaskedAbout: subject, notShownTonight: true, fixedNames: { 1: subject } }, ctx.rng);
  if (!r.ok || !r.draws[0]) return { deck: s.deck, question: null };
  const d = r.draws[0];
  const picked = pickDraw(ctx.content, r.state, d.drawId);
  if (!picked) return { deck: s.deck, question: null };
  // strict Asked about this subject (persisted; never reshuffled)
  const asked = markAsked(picked, d.drawId, subject) ?? picked;
  return { deck: asked, question: { drawId: d.drawId, text: d.display.text ?? '', dir: d.display.dir, language: d.display.language, textAr: d.display.translationAr?.text ?? null } };
}

function startRound(s: EayState, turn: number, ctx: GameContext): EayState {
  const subject = s.order[turn]!;
  const base: EayState = { ...resetRound(s), stage: 'writing', turn, round: turn + 1, subject };
  const { deck, question } = drawQuestion(base, subject, ctx);
  // no eligible question → the engine pauses for the laptop host (⚙️ Skip round = next subject, or End game)
  return question ? { ...base, deck, question } : { ...base, deck, exhausted: true };
}

function nextTurn(s: EayState, from: number): number | null {
  for (let t = from + 1; t < s.order.length; t += 1) if (s.players.includes(s.order[t]!)) return t;
  return null;
}

function afterRound(s: EayState, ctx: GameContext): EayState {
  const t = nextTurn(s, s.turn);
  return t === null ? startFinale(s) : startRound(s, t, ctx);
}

function startFinale(s: EayState): EayState {
  return { ...resetRound(s), stage: 'finaleWrite', subject: null, round: s.order.length + 1, sets: [], setIndex: 0, page: 0, deferred: false, help: {} };
}

/** Opens a finale set: Style C presents first; A/B vote straight away (each voter gets their own random order). */
function openSet(s: EayState, index: number, ctx: GameContext): EayState {
  if (s.finaleStyle === 'presenting') return { ...s, stage: 'finalePresent', setIndex: index };
  return startSetVote(s, index, ctx);
}

function startSetVote(s: EayState, index: number, ctx: GameContext): EayState {
  const set = s.sets[index]!;
  const voters = s.players.filter((p) => p !== set.author);
  const ids = set.statements.map((x) => x.id);
  const orders = Object.fromEntries(voters.map((v) => [v, shuffle([...ids], ctx.rng)]));
  const sets = s.sets.map((x, i) => (i === index ? { ...x, orders, votes: {} } : x));
  return { ...s, sets, stage: 'finaleVote', setIndex: index };
}

/** The next set whose author is still in the game (players who left are skipped). */
function nextSet(s: EayState, from: number): number | null {
  for (let i = from + 1; i < s.sets.length; i += 1) if (s.players.includes(s.sets[i]!.author)) return i;
  return null;
}

/** Reveals set `index` (points awarded exactly once). */
function revealSet(s: EayState, index: number): { state: EayState; awards: Record<string, number> } {
  const set = s.sets[index]!;
  const id = `f${index}`;
  if (set.revealed || s.completed.includes(id)) return { state: { ...s, stage: 'finaleReveal', setIndex: index }, awards: {} };
  const points = scoreSet(set);
  const sets = s.sets.map((x, i) => (i === index ? { ...x, revealed: true, points } : x));
  return { state: { ...s, sets, stage: 'finaleReveal', setIndex: index, completed: [...s.completed, id] }, awards: onlyPlayers(points, s.players) };
}

/** After the finale (and the discussion): one top scorer wins; a tie → tiebreaker (or a shared win). */
function afterFinale(s: EayState, ctx: GameContext): EayState {
  const top = topScorers(s.players, ctx.scores ?? {});
  if (top.length <= 1) return { ...s, winners: top };
  const voters = s.players.filter((p) => !top.includes(p));
  // Owner-review default: everyone is tied (nobody left to vote) → all tied players share the win.
  if (!voters.length) return { ...s, winners: top };
  const tied = s.order.filter((p) => top.includes(p));
  return { ...s, stage: 'tbWrite', tied, stories: {}, tellerIndex: 0, tbVotes: {}, help: {}, subject: null };
}

function finishTiebreak(s: EayState): string[] {
  const counts = fooledCounts(s.tied, s.stories, s.tbVotes);
  const best = Math.max(...s.tied.map((t) => counts[t] ?? 0));
  return s.tied.filter((t) => (counts[t] ?? 0) === best);
}

function token(ctx: GameContext, n: number): string[] {
  return withPlayIds(Array.from({ length: n }, () => ({})), ctx.rng).map((x) => x.id);
}

function finaleIssue(payload: unknown): string | null {
  const p = (payload ?? {}) as { statements?: unknown; lie?: unknown };
  if (!Array.isArray(p.statements) || p.statements.length !== 3) return 'shape';
  if (!p.statements.every((x) => textOk(x, EAY_MAX.statement))) return 'length';
  if (p.lie !== 0 && p.lie !== 1 && p.lie !== 2) return 'lie';
  return null;
}

function storyIssue(payload: unknown): string | null {
  const p = (payload ?? {}) as { topic?: unknown; truth?: unknown; lie?: unknown };
  if (!textOk(p.topic, EAY_MAX.topic) || !textOk(p.truth, EAY_MAX.story) || !textOk(p.lie, EAY_MAX.story)) return 'shape';
  return null;
}

/** A private random Help topic for one player (topic + recipient restrictions); never the same one twice in a row. */
function drawHelp(s: EayState, player: string, ctx: GameContext): EayState | null {
  if (!ctx.content || !s.deck) return null;
  let deck = s.deck;
  const prev = s.help[player];
  const prevCard = prev?.drawId ? deck.draws[prev.drawId]?.card : undefined;
  if (prev?.drawId) deck = releaseDraw(deck, prev.drawId) ?? deck;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const r = drawCards(ctx.content, deck, { cardTypes: HELP_TYPES, count: 1, recipient: player }, ctx.rng);
    if (!r.ok || !r.draws[0]) return null;
    const d = r.draws[0];
    if (d.card === prevCard && attempt < 3) {
      deck = releaseDraw(r.state, d.drawId) ?? r.state;
      continue;
    }
    return { ...s, deck: r.state, help: { ...s.help, [player]: { drawId: d.drawId, text: d.display.text ?? '', dir: d.display.dir, textAr: d.display.translationAr?.text ?? null } } };
  }
  return null;
}

/** Help suggestions are private and temporary: released (never "shown", no history) when writing ends. */
function releaseHelp(s: EayState): EayState {
  let deck = s.deck;
  for (const h of Object.values(s.help)) if (deck && h.drawId) deck = releaseDraw(deck, h.drawId) ?? deck;
  return { ...s, deck, help: {} };
}

function voteTimerFor(s: EayState): number | 'noLimit' {
  return s.tbVoteTimer === 'noLimit' ? 'noLimit' : s.tbVoteTimer * Math.max(1, s.tied.length);
}

// ───────────────────────────────────────────────────────────── module

export const eayGame: GameModule<EayState> = {
  key: 'eay',
  /** Live timer editing (2026-12-14): setting → the state field the phases read (applies from the next phase). */
  timerFields: { writeSeconds: 'writeTimer', voteSeconds: 'voteTimer', finaleWriteSeconds: 'finaleWriteTimer', finaleVoteSeconds: 'finaleVoteTimer', presentSeconds: 'presentTimer', tiebreakVoteSeconds: 'tbVoteTimer' },
  settingsSpec: EAY_SETTINGS,
  minPlayers: MIN_PLAYERS.eay,

  setup(ctx) {
    const players = [...ctx.players];
    const starter = ctx.starter && players.includes(ctx.starter) ? ctx.starter : players[0]!;
    const order = subjectOrder(ctx.joinOrder, players, starter);
    const st = String(ctx.settings.finaleStyle ?? 'quick');
    return {
      stage: 'intro',
      round: 0,
      skips: 0,
      players,
      joinOrder: [...ctx.joinOrder],
      starter,
      order,
      turn: 0,
      subject: order[0]!,
      writeTimer: secondsToTimer(ctx.settings.writeSeconds ?? 60),
      voteTimer: secondsToTimer(ctx.settings.voteSeconds ?? 20),
      finaleWriteTimer: secondsToTimer(ctx.settings.finaleWriteSeconds ?? 'noLimit'),
      finaleVoteTimer: secondsToTimer(ctx.settings.finaleVoteSeconds ?? 10),
      presentTimer: secondsToTimer(ctx.settings.presentSeconds ?? 120),
      tbVoteTimer: secondsToTimer(ctx.settings.tiebreakVoteSeconds ?? 10),
      finaleStyle: (['quick', 'discussion', 'presenting'].includes(st) ? st : 'quick') as FinaleStyle,
      revealTiming: ctx.settings.revealTiming === 'afterEach' ? 'afterEach' : 'afterEveryone',
      showExample: ctx.settings.showExample !== false,
      scoreEvery: String(ctx.settings.scoreboardEvery ?? 'half'),
      scoreMs: Number(ctx.settings.scoreboardSeconds ?? 10) * 1000,
      scoreCheck: false,
      deck: ctx.content ? newDeckState() : null,
      exhausted: false,
      question: null,
      answers: [],
      votes: {},
      roundPoints: null,
      log: [],
      completed: [],
      sets: [],
      setIndex: 0,
      deferred: false,
      page: 0,
      help: {},
      tied: [],
      stories: {},
      tellerIndex: 0,
      tbVotes: {},
      winners: null,
    };
  },

  checkSetup(ctx: SetupContext) {
    // a subject + at least two guessers (owner-review default: minimum 3 players)
    if (ctx.players.length < 3) return 'notAllowed';
    // dynamic content check: every participant needs at least one eligible question about them
    // (generic code — it never says that a restriction or the Asked history caused it)
    if (ctx.content) {
      for (const p of ctx.players) {
        const n = countDrawable(ctx.content, { cardTypes: QUESTION_TYPES, turnPlayer: p, subject: p, unaskedAbout: p, notShownTonight: true, fixedNames: { 1: p } });
        if (n < 1) return 'contentExhausted';
      }
    }
    return null;
  },

  phase(s): PhaseInfo {
    const base = `r${s.round}.${s.skips}:${s.stage}`;
    const set = s.sets[s.setIndex];
    const first = s.players[0] ?? s.starter;
    switch (s.stage) {
      case 'intro':
        return { id: base, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.order[0] ?? first, roleHolder: s.order[0] ?? first };
      case 'writing':
        if (s.exhausted) return { id: `${base}.x`, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.subject };
        return { id: base, submitters: [...s.players], timer: s.writeTimer, addTimeAllowed: true, anonymous: true, nextBy: null, roleHolder: s.subject };
      case 'voting':
        return { id: base, submitters: s.players.filter((p) => p !== s.subject), timer: s.voteTimer, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.subject };
      case 'reveal': {
        const by = s.subject && s.players.includes(s.subject) ? s.subject : first;
        return { id: base, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: by, roleHolder: by };
      }
      case 'scoreboard': {
        // periodic standings (owner 2026-12-13): advance by themselves; the subject may Continue sooner
        const by = s.subject && s.players.includes(s.subject) ? s.subject : first;
        return { id: base, submitters: [], timer: s.scoreMs ?? 10_000, addTimeAllowed: false, anonymous: false, nextBy: by, roleHolder: by };
      }
      case 'finaleWrite':
        return { id: base, submitters: [...s.players], timer: s.finaleWriteTimer, addTimeAllowed: true, anonymous: false, nextBy: null, roleHolder: null };
      case 'finalePresent':
        return { id: `${base}.s${s.setIndex}`, submitters: [], timer: s.presentTimer, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: set?.author ?? null };
      case 'finaleVote':
        return { id: `${base}.s${s.setIndex}`, submitters: s.players.filter((p) => p !== set?.author), timer: s.finaleVoteTimer, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: set?.author ?? null };
      case 'finaleReveal': {
        const by = set && s.players.includes(set.author) ? set.author : first;
        return { id: `${base}.s${s.setIndex}${s.deferred ? 'd' : ''}`, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: by, roleHolder: by };
      }
      case 'discussion':
        // ⬅️ ➡️ / Finish from any phone (game actions carry the page they were tapped on → no double advance)
        return { id: base, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: null };
      case 'tbWrite':
        return { id: `${base}.tb`, submitters: [...s.tied], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.tied[0] ?? null };
      case 'tbStory': {
        const teller = s.tied[s.tellerIndex] ?? null;
        return { id: `${base}.tb${s.tellerIndex}`, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: teller };
      }
      case 'tbVote':
        return { id: `${base}.tbv`, submitters: s.players.filter((p) => !s.tied.includes(p)), timer: voteTimerFor(s), addTimeAllowed: true, anonymous: false, nextBy: null, roleHolder: s.tied[0] ?? null };
      case 'tbReveal': {
        const by = s.tied.find((t) => s.players.includes(t)) ?? first;
        return { id: `${base}.tbr`, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: by, roleHolder: by };
      }
    }
  },

  validateSubmission(s, playerId, payload) {
    if (s.stage === 'writing') {
      if (s.exhausted || !s.players.includes(playerId)) return 'wrongPhase';
      return textOk((payload as { text?: unknown } | null)?.text, EAY_MAX.answer) ? null : 'invalidPayload';
    }
    if (s.stage === 'voting') {
      if (playerId === s.subject) return 'notYourTurn';
      const id = (payload as { answer?: unknown } | null)?.answer;
      const a = s.answers.find((x) => x.id === id);
      if (!a) return 'invalidPayload';
      return a.author === playerId ? 'notAllowed' : null; // never your own fake
    }
    if (s.stage === 'finaleWrite') return finaleIssue(payload) ? 'invalidPayload' : null;
    if (s.stage === 'finaleVote') {
      const set = s.sets[s.setIndex];
      if (!set || playerId === set.author) return 'notYourTurn';
      const id = (payload as { statement?: unknown } | null)?.statement;
      return set.statements.some((x) => x.id === id) ? null : 'invalidPayload';
    }
    if (s.stage === 'tbWrite') {
      if (!s.tied.includes(playerId)) return 'notYourTurn';
      return storyIssue(payload) ? 'invalidPayload' : null;
    }
    if (s.stage === 'tbVote') {
      if (s.tied.includes(playerId)) return 'notYourTurn';
      const v = (payload as { votes?: unknown } | null)?.votes as Record<string, unknown> | undefined;
      if (!v || typeof v !== 'object') return 'invalidPayload';
      const ok = s.tied.filter((t) => s.stories[t]).every((t) => v[t] === 'true' || v[t] === 'lie') && Object.keys(v).every((k) => s.tied.includes(k));
      return ok ? null : 'invalidPayload';
    }
    return 'wrongPhase';
  },

  onPhaseEnd(s, input, ctx) {
    if (s.stage === 'scoreboard') return { ok: true, state: afterRound(s, ctx) };
    if (s.stage === 'writing') {
      if (s.exhausted || !s.subject) return { ok: false, code: 'wrongPhase' };
      const subject = s.subject;
      const truth = input.entries.find((e) => e.playerId === subject);
      // Owner-review default: the subject wrote nothing → the round is thrown away (nobody scores) → next subject
      if (!truth) return { ok: true, state: afterRound(resetRound(s), ctx) };
      const list = input.entries.map((e) => {
        const text = clean((e.payload as { text: string }).text);
        return { author: e.playerId, text, dir: detect(text).dir, truth: e.playerId === subject };
      });
      // server shuffle (never arrival order) + stable random ids (votes name ids, never positions)
      const answers = withPlayIds(shuffle(list, ctx.rng), ctx.rng);
      const next: EayState = { ...s, answers, votes: {} };
      // Owner-review default: no fakes at all → straight to the reveal, nobody scores
      if (answers.length < 2) return finalizeRound(next, {});
      return { ok: true, state: { ...next, stage: 'voting' } };
    }
    if (s.stage === 'voting') {
      const votes = Object.fromEntries(input.entries.map((e) => [e.playerId, (e.payload as { answer: string }).answer]));
      return finalizeRound({ ...s, votes }, votes);
    }
    if (s.stage === 'finaleWrite') {
      const byPlayer = new Map(input.entries.map((e) => [e.playerId, e.payload as { statements: string[]; lie: number }]));
      const sets: FinaleSet[] = [];
      for (const p of s.order) {
        const w = byPlayer.get(p);
        if (!w || !s.players.includes(p)) continue; // nothing written → no set (owner-review default)
        const ids = token(ctx, 3);
        sets.push({ author: p, statements: w.statements.map((t, i) => ({ id: ids[i]!, text: clean(t), dir: detect(t).dir, lie: i === w.lie })), orders: {}, votes: {}, voted: false, revealed: false, points: null });
      }
      const st = releaseHelp({ ...s, sets, setIndex: 0 });
      if (!sets.length) return { ok: true, state: afterFinale(st, ctx) };
      return { ok: true, state: openSet(st, 0, ctx) };
    }
    if (s.stage === 'finalePresent') return { ok: true, state: startSetVote(s, s.setIndex, ctx) };
    if (s.stage === 'finaleVote') {
      const votes = Object.fromEntries(input.entries.map((e) => [e.playerId, (e.payload as { statement: string }).statement]));
      const sets = s.sets.map((x, i) => (i === s.setIndex ? { ...x, votes, voted: true } : x));
      const st: EayState = { ...s, sets };
      if (s.finaleStyle === 'presenting' && s.revealTiming === 'afterEveryone') {
        const n = nextSet(st, s.setIndex);
        if (n !== null) return { ok: true, state: openSet(st, n, ctx) };
        // everyone has presented → reveal every set one by one (deferred)
        const r = revealSet({ ...st, deferred: true }, st.sets.findIndex((x) => x.voted));
        return { ok: true, state: r.state, awards: r.awards };
      }
      const r = revealSet(st, s.setIndex);
      return { ok: true, state: r.state, awards: r.awards };
    }
    if (s.stage === 'tbWrite') {
      const stories: Record<string, TbStory> = {};
      for (const e of input.entries) {
        const p = e.payload as { topic: string; truth: string; lie: string };
        stories[e.playerId] = { topic: clean(p.topic), topicDir: detect(p.topic).dir, truth: clean(p.truth), lie: clean(p.lie), picked: ctx.rng.next() < 0.5 ? 'truth' : 'lie' };
      }
      const tied = s.tied.filter((t) => stories[t]);
      if (tied.length <= 1) return { ok: true, state: { ...s, stories, winners: tied.length ? tied : [...s.tied] } };
      return { ok: true, state: releaseHelp({ ...s, stories, tied, stage: 'tbStory', tellerIndex: 0 }) };
    }
    if (s.stage === 'tbVote') {
      const tbVotes = Object.fromEntries(input.entries.map((e) => [e.playerId, (e.payload as { votes: Record<string, 'true' | 'lie'> }).votes]));
      return { ok: true, state: { ...s, tbVotes, stage: 'tbReveal' } };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  onNext(s, ctx) {
    if (s.stage === 'intro') return { ok: true, state: startRound(s, 0, ctx) };
    // Next round (owner 2026-12-13): ONE tap — the next subject, or first the periodic standings when due
    if (s.stage === 'reveal') {
      if (checkpointDue(s.scoreEvery ?? 'half', s.log.length, s.order.length)) return { ok: true, state: { ...s, stage: 'scoreboard', scoreCheck: false } };
      return { ok: true, state: afterRound({ ...s, scoreCheck: false }, ctx) };
    }
    if (s.stage === 'scoreboard') return { ok: true, state: afterRound(s, ctx) };
    if (s.stage === 'finaleReveal') {
      if (s.deferred) {
        for (let i = s.setIndex + 1; i < s.sets.length; i += 1) {
          if (!s.sets[i]!.voted) continue;
          const r = revealSet(s, i);
          return { ok: true, state: r.state, awards: r.awards };
        }
      } else {
        const n = nextSet(s, s.setIndex);
        if (n !== null) return { ok: true, state: openSet(s, n, ctx) };
      }
      if (s.finaleStyle === 'discussion' && votedSets(s).length) return { ok: true, state: { ...s, stage: 'discussion', page: 0 } };
      return { ok: true, state: afterFinale(s, ctx) };
    }
    if (s.stage === 'tbReveal') return { ok: true, state: { ...s, winners: finishTiebreak(s) } };
    return { ok: false, code: 'wrongPhase' };
  },

  handleAction(s, playerId, action, ctx) {
    if (!s.players.includes(playerId)) return { ok: false, code: 'notAllowed' };
    const open = scoreCheckAction(action);
    if (open !== null) {
      // Score Check: the current subject, on the completed reveal only; view-only (no phase change)
      if (s.stage !== 'reveal') return { ok: false, code: 'wrongPhase' };
      if (playerId !== s.subject) return { ok: false, code: 'notYourTurn' };
      return { ok: true, state: { ...s, scoreCheck: open } };
    }
    const a = (action ?? {}) as { type?: string; page?: unknown };
    if (a.type === 'helpTopic') {
      const allowed = s.stage === 'finaleWrite' || (s.stage === 'tbWrite' && s.tied.includes(playerId));
      if (!allowed) return { ok: false, code: 'wrongPhase' };
      const st = drawHelp(s, playerId, ctx);
      return st ? { ok: true, state: st } : { ok: false, code: 'contentExhausted' };
    }
    if (a.type === 'presentDone') {
      if (s.stage !== 'finalePresent') return { ok: false, code: 'wrongPhase' };
      if (s.sets[s.setIndex]?.author !== playerId) return { ok: false, code: 'notYourTurn' };
      return { ok: true, state: startSetVote(s, s.setIndex, ctx) };
    }
    if (a.type === 'browsePrev' || a.type === 'browseNext' || a.type === 'finishDiscussion') {
      if (s.stage !== 'discussion') return { ok: false, code: 'wrongPhase' };
      if (a.page !== s.page) return { ok: false, code: 'stalePhase' }; // another phone already moved the page
      if (a.type === 'finishDiscussion') return { ok: true, state: afterFinale(s, ctx) };
      const last = votedSets(s).length - 1;
      const page = a.type === 'browseNext' ? s.page + 1 : s.page - 1;
      if (page < 0 || page > last) return { ok: false, code: 'notAllowed' };
      return { ok: true, state: { ...s, page } };
    }
    if (a.type === 'storyDone') {
      if (s.stage !== 'tbStory') return { ok: false, code: 'wrongPhase' };
      if (s.tied[s.tellerIndex] !== playerId) return { ok: false, code: 'notYourTurn' };
      if (s.tellerIndex + 1 < s.tied.length) return { ok: true, state: { ...s, tellerIndex: s.tellerIndex + 1 } };
      return { ok: true, state: { ...s, stage: 'tbVote', tbVotes: {} } };
    }
    return { ok: false, code: 'invalidPayload' };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    if (mode === 'timeoutRules') return s; // their timers play out; nothing written = nothing to vote on
    const players = s.players.filter((p) => p !== playerId);
    const next: EayState = { ...s, players };
    if (!players.length) return next;
    const live = ['writing', 'voting'].includes(s.stage);
    // the subject left an unfinished round → thrown away (nobody scores) → next subject (owner-review default)
    if (s.subject === playerId && live) return afterRound(resetRound(next), ctx);
    if (s.stage === 'finaleWrite') return { ...next, help: Object.fromEntries(Object.entries(s.help).filter(([p]) => p !== playerId)) };
    if ((s.stage === 'finalePresent' || s.stage === 'finaleVote') && s.sets[s.setIndex]?.author === playerId) {
      // the presenter / author left → their set is skipped (no points)
      const n = nextSet(next, s.setIndex);
      if (n !== null) return openSet(next, n, ctx);
      if (s.finaleStyle === 'presenting' && s.revealTiming === 'afterEveryone') {
        // nothing can be awarded here: a "reveal pending" step (setIndex -1) — Next reveals the first voted set
        if (next.sets.some((x) => x.voted)) return { ...next, deferred: true, stage: 'finaleReveal', setIndex: -1 };
      }
      return next.finaleStyle === 'discussion' && votedSets(next).length ? { ...next, stage: 'discussion', page: 0 } : afterFinale(next, ctx);
    }
    if (s.tied.includes(playerId) && ['tbWrite', 'tbStory', 'tbVote'].includes(s.stage)) {
      const tied = s.tied.filter((t) => t !== playerId);
      if (tied.length <= 1) return { ...next, tied, winners: tied };
      const tellerIndex = s.stage === 'tbStory' ? Math.min(s.tellerIndex, tied.length - 1) : s.tellerIndex;
      return { ...next, tied, tellerIndex };
    }
    if (s.stage === 'tbVote' || s.stage === 'tbWrite' || s.stage === 'tbStory') {
      // the last non-tied voter left → nobody can vote → shared win (owner-review default)
      if (!players.some((p) => !s.tied.includes(p))) return { ...next, winners: s.tied.filter((t) => players.includes(t)) };
    }
    return next;
  },

  skipRound(s, ctx) {
    // ⚙️ Skip round (shared rule): an UNFINISHED round is thrown away — nobody scores — and the SAME subject gets a
    // fresh question (the shown one stays Asked). Exhausted content → the subject's turn is skipped. A completed
    // round is never replayed. Finale: the current set is skipped. Tiebreaker: ends with a shared win (no points).
    if (s.stage === 'intro') return startRound(s, 0, ctx);
    if (s.stage === 'writing' || s.stage === 'voting') {
      if (s.exhausted) return afterRound(resetRound(s), ctx);
      return startRound({ ...s, skips: s.skips + 1 }, s.turn, ctx);
    }
    if (s.stage === 'reveal' || s.stage === 'scoreboard') return afterRound({ ...s, scoreCheck: false }, ctx);
    if (s.stage === 'finaleWrite') return afterFinale(releaseHelp(s), ctx);
    if (s.stage === 'finalePresent' || s.stage === 'finaleVote' || s.stage === 'finaleReveal') {
      const n = s.deferred ? null : nextSet(s, s.setIndex);
      if (n !== null) return openSet({ ...s, skips: s.skips + 1 }, n, ctx);
      return afterFinale(s, ctx);
    }
    if (s.stage === 'discussion') return afterFinale(s, ctx);
    return { ...s, winners: s.stage === 'tbReveal' ? finishTiebreak(s) : [...s.tied] };
  },

  contentExhausted: (s) => s.exhausted,
  deck: (s) => s.deck,
  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],
  checkWinner(s) {
    return s.winners && s.winners.length ? { kind: 'winners', winners: [...s.winners] } : { kind: 'none' };
  },

  projectorView(s, scores) {
    const set = s.sets[s.setIndex] ?? null;
    const revealRound = s.stage === 'reveal' || s.stage === 'scoreboard';
    return {
      eay: true,
      stage: s.stage,
      round: s.round,
      rounds: s.order.length,
      order: s.order,
      turn: s.turn,
      scoreCheck: s.scoreCheck && s.stage === 'reveal' ? standings(s.players, scores) : null,
      scoreEvery: s.scoreEvery ?? 'half',
      subject: s.subject,
      players: s.players,
      settings: { showExample: s.showExample, finaleStyle: s.finaleStyle, revealTiming: s.revealTiming },
      exhausted: s.exhausted,
      question: s.question && ['writing', 'voting', 'reveal', 'scoreboard'].includes(s.stage) ? { text: s.question.text, dir: s.question.dir } : null,
      // answers: anonymous while voting (no authors, no truth); authors + truth only at the reveal
      answers:
        s.stage === 'voting' || revealRound
          ? s.answers.map((a) => ({ id: a.id, text: a.text, dir: a.dir, ...(revealRound ? { author: a.author, truth: a.truth, voters: Object.keys(s.votes).filter((v) => s.votes[v] === a.id) } : {}) }))
          : [],
      roundPoints: revealRound ? s.roundPoints : null,
      nextSubject: revealRound ? (nextTurn(s, s.turn) === null ? null : s.order[nextTurn(s, s.turn)!]) : null,
      // finale: the projector NEVER sees statements (A/B); Style C shows only the presenter's while presenting and at reveals
      finale: ['finaleWrite', 'finalePresent', 'finaleVote', 'finaleReveal', 'discussion'].includes(s.stage)
        ? {
            setIndex: s.setIndex,
            sets: s.sets.length,
            author: set?.author ?? null,
            statements:
              set && (s.stage === 'finaleReveal' || (s.stage === 'finalePresent' && s.finaleStyle === 'presenting') || (s.stage === 'finaleVote' && s.finaleStyle === 'presenting'))
                ? set.statements.map((x) => ({ id: x.id, text: x.text, dir: x.dir, ...(s.stage === 'finaleReveal' ? { lie: x.lie, voters: Object.keys(set.votes).filter((v) => set.votes[v] === x.id) } : {}) }))
                : null,
            points: s.stage === 'finaleReveal' ? set?.points ?? null : null,
            deferred: s.deferred,
            page: s.stage === 'discussion' ? s.page : null,
            discussion: s.stage === 'discussion' ? discussionPage(s, s.page) : null,
          }
        : null,
      tiebreak: ['tbWrite', 'tbStory', 'tbVote', 'tbReveal'].includes(s.stage)
        ? {
            tied: s.tied,
            teller: s.stage === 'tbStory' ? s.tied[s.tellerIndex] ?? null : null,
            topics: s.stage === 'tbWrite' ? null : Object.fromEntries(s.tied.filter((t) => s.stories[t]).map((t) => [t, { text: s.stories[t]!.topic, dir: s.stories[t]!.topicDir }])),
            // which story was picked (and whether it is true) is secret until the reveal
            reveal: s.stage === 'tbReveal' ? tbRevealView(s) : null,
          }
        : null,
      winners: s.winners,
      scores,
      finalScores: scores,
    };
  },

  playerView(s, me) {
    const set = s.sets[s.setIndex] ?? null;
    const revealRound = s.stage === 'reveal' || s.stage === 'scoreboard';
    const isSubject = s.subject === me;
    const mineAnswer = s.answers.find((a) => a.author === me);
    return {
      eay: true,
      stage: s.stage,
      round: s.round,
      rounds: s.order.length,
      order: s.order,
      subject: s.subject,
      isSubject,
      canScoreCheck: s.stage === 'reveal' && isSubject,
      scoreCheckOpen: !!s.scoreCheck && s.stage === 'reveal',
      players: s.players,
      settings: { showExample: s.showExample, finaleStyle: s.finaleStyle, revealTiming: s.revealTiming },
      exhausted: s.exhausted,
      question: s.question && ['writing', 'voting', 'reveal', 'scoreboard'].includes(s.stage) ? { text: s.question.text, dir: s.question.dir, textAr: s.question.textAr } : null,
      // voting: the anonymous answers (ids), your own marked so you can't pick it; authors only at the reveal
      answers:
        s.stage === 'voting' || revealRound
          ? s.answers.map((a) => ({ id: a.id, text: a.text, dir: a.dir, mine: a.author === me, ...(revealRound ? { author: a.author, truth: a.truth, voters: Object.keys(s.votes).filter((v) => s.votes[v] === a.id) } : {}) }))
          : [],
      myAnswerId: s.stage === 'voting' && mineAnswer ? mineAnswer.id : null,
      roundPoints: revealRound ? s.roundPoints : null,
      nextSubject: revealRound ? (nextTurn(s, s.turn) === null ? null : s.order[nextTurn(s, s.turn)!]) : null,
      help: (s.stage === 'finaleWrite' || s.stage === 'tbWrite') && s.help[me] ? { text: s.help[me]!.text, dir: s.help[me]!.dir, textAr: s.help[me]!.textAr } : null,
      finale: ['finaleWrite', 'finalePresent', 'finaleVote', 'finaleReveal', 'discussion'].includes(s.stage)
        ? {
            setIndex: s.setIndex,
            sets: s.sets.length,
            author: set?.author ?? null,
            isAuthor: set?.author === me,
            // own set: the author sees their own statements (+ which is the lie); voters see the 3 in their own order
            mine: set && set.author === me && s.stage !== 'finaleReveal' ? set.statements.map((x) => ({ id: x.id, text: x.text, dir: x.dir, lie: x.lie })) : null,
            ballot:
              set && s.stage === 'finaleVote' && set.author !== me && set.orders[me]
                ? set.orders[me]!.map((id) => set.statements.find((x) => x.id === id)!).map((x) => ({ id: x.id, text: x.text, dir: x.dir }))
                : null,
            statements:
              set && (s.stage === 'finaleReveal' || (s.finaleStyle === 'presenting' && s.stage === 'finalePresent'))
                ? (set.author !== me && set.orders[me] ? set.orders[me]!.map((id) => set.statements.find((x) => x.id === id)!) : set.statements).map((x) => ({
                    id: x.id,
                    text: x.text,
                    dir: x.dir,
                    ...(s.stage === 'finaleReveal' ? { lie: x.lie, voters: Object.keys(set.votes).filter((v) => set.votes[v] === x.id) } : {}),
                  }))
                : null,
            myVote: set && (s.stage === 'finaleReveal' || s.stage === 'finaleVote') ? set.votes[me] ?? null : null,
            points: s.stage === 'finaleReveal' ? set?.points ?? null : null,
            deferred: s.deferred,
            page: s.stage === 'discussion' ? s.page : null,
            discussion: s.stage === 'discussion' ? discussionPage(s, s.page) : null,
          }
        : null,
      tiebreak: ['tbWrite', 'tbStory', 'tbVote', 'tbReveal'].includes(s.stage)
        ? {
            tied: s.tied,
            isTied: s.tied.includes(me),
            teller: s.stage === 'tbStory' ? s.tied[s.tellerIndex] ?? null : null,
            // only the teller knows which story was picked and whether it is true
            myStory: s.stories[me] && s.stage !== 'tbWrite' ? { topic: s.stories[me]!.topic, text: s.stories[me]!.picked === 'truth' ? s.stories[me]!.truth : s.stories[me]!.lie, isTrue: s.stories[me]!.picked === 'truth' } : null,
            topics: s.stage === 'tbWrite' ? null : Object.fromEntries(s.tied.filter((t) => s.stories[t]).map((t) => [t, { text: s.stories[t]!.topic, dir: s.stories[t]!.topicDir }])),
            reveal: s.stage === 'tbReveal' ? tbRevealView(s) : null,
          }
        : null,
      winners: s.winners,
      // personal summary: own rounds (public after each reveal)
      myRounds: s.log.filter((l) => l.subject === me || l.answers.some((a) => a.author === me || a.voters.includes(me))).map((l) => ({ id: l.id, round: l.round, subject: l.subject, question: l.question, points: l.points[me] ?? 0, wasSubject: l.subject === me, found: l.answers.some((x) => x.truth && x.voters.includes(me)), fooled: l.answers.find((x) => x.author === me && !x.truth)?.voters.length ?? 0 })),
    };
  },
};

function finalizeRound(s: EayState, votes: Record<string, string>): { ok: true; state: EayState; awards: Record<string, number> } {
  const id = `r${s.round}`;
  if (s.completed.includes(id) || !s.subject || !s.question) return { ok: true, state: { ...s, stage: 'reveal' }, awards: {} };
  const points = onlyPlayers(scoreAnswers(s.subject, s.answers, votes), s.players);
  const log: RoundLog = {
    id,
    round: s.round,
    subject: s.subject,
    question: { text: s.question.text, dir: s.question.dir },
    truth: s.answers.find((a) => a.truth)?.text ?? '',
    answers: s.answers.map((a) => ({ author: a.author, text: a.text, truth: a.truth, voters: Object.keys(votes).filter((v) => votes[v] === a.id) })),
    points,
  };
  return { ok: true, state: { ...s, votes, stage: 'reveal', roundPoints: points, log: [...s.log, log], completed: [...s.completed, id] }, awards: points };
}

/** Discussion browser page: one author's 3 statements, truth / lie, and who picked each (after all votes). */
function votedSets(s: EayState): FinaleSet[] {
  return s.sets.filter((x) => x.voted);
}

function discussionPage(s: EayState, page: number) {
  const set = votedSets(s)[page];
  if (!set) return null;
  const pages = votedSets(s).length;
  return { author: set.author, page, pages, statements: set.statements.map((x) => ({ id: x.id, text: x.text, dir: x.dir, lie: x.lie, voters: Object.keys(set.votes).filter((v) => set.votes[v] === x.id) })) };
}

function tbRevealView(s: EayState) {
  const counts = fooledCounts(s.tied, s.stories, s.tbVotes);
  return {
    stories: s.tied
      .filter((t) => s.stories[t])
      .map((t) => {
        const st = s.stories[t]!;
        return {
          player: t,
          topic: st.topic,
          text: st.picked === 'truth' ? st.truth : st.lie,
          isTrue: st.picked === 'truth',
          fooled: Object.keys(s.tbVotes).filter((v) => {
            const vote = s.tbVotes[v]![t];
            return st.picked === 'truth' ? vote === 'lie' : vote === 'true';
          }),
          count: counts[t] ?? 0,
        };
      }),
    winners: finishTiebreak(s),
  };
}
