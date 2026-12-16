import type { Language } from '@board-batikh/shared';
import type { GameContext, GameModule, PhaseInfo } from '../../engine';
import { nextInJoinOrder, secondsToTimer, shuffle } from '../../engine';
import { fillTemplate, parseTemplate } from '../../content/templates';
import { countDrawable, drawCards, newDeckState, pickDraw, releaseDraw } from '../../selection/deck';
import type { ContentSnapshot, DeckState } from '../../selection/types';
import { checkpointDue, scoreboardSettings, scoreCheckAction, standings } from '../shared/score-check';
import { MIN_PLAYERS, scoreboardEveryFor } from '../shared/adaptive';
import { groupAnswers, herdTiedLeaders, herdWinner, scoreRound, type AnswerEntry, type AnswerGroup, type RoundResult, type ScoringMode } from './herd-rules';

/**
 * HERD MENTALITY (decisions.md §8; design.md Topics 5–8; owner answers 2026-12-09).
 *
 * intro (starter taps Begin) → choosing (reader picks one of N private options — no time limit — or
 * Write your own) → [writing (reader, write timer, no +30 s)] → answering (everyone incl. the reader,
 * answer timer, +30 s, edit after submit) → merging (EVERY round: projector shows every answer with
 * its player; the admin player — or the game's starter when the admin isn't playing — merges answers
 * the group says are the same, then Done) → reveal (groups smallest → biggest, scoring, pink cow;
 * reader taps Next) → scoreboard (cow count, next reader; reader taps Next) → next round.
 *
 * Owner answers 2026-12-09: no answer → sits the round out (no group, no cow) · tie for the win →
 * play on until one eligible player is alone at the top · ranges below.
 */

export type HerdStage = 'intro' | 'choosing' | 'writing' | 'answering' | 'merging' | 'reveal' | 'scoreboard';

export interface HerdQuestion {
  kind: 'card' | 'custom';
  drawId: string | null;
  text: string;
  language: Language | null;
  dir: 'ltr' | 'rtl';
  /** Stored Arabic translation of an English card (private per-phone Translate), if usable. */
  translationAr: string | null;
}

export interface HerdMoment {
  /** Stable identity of the completed round (one per round number — a round completes once). */
  id: string;
  round: number;
  question: string;
  dir: 'ltr' | 'rtl';
  answer: string;
  others: number;
  points: number;
}

export interface HerdState {
  stage: HerdStage;
  round: number;
  skips: number;
  players: string[];
  /** Tonight's join order (reader rotation). */
  joinOrder: string[];
  starter: string;
  reader: string;
  admin: string | null;
  scoring: ScoringMode;
  target: number;
  answerTimer: number | 'noLimit';
  writeTimer: number | 'noLimit';
  optionCount: number;
  pinkCow: boolean;
  showExample: boolean;
  deck: DeckState | null;
  offers: string[];
  question: HerdQuestion | null;
  answers: AnswerEntry[];
  noAnswer: string[];
  baseGroups: AnswerGroup[];
  merges: string[][];
  mergeRev: number;
  result: (RoundResult & { cowFrom: string | null; cowTo: string | null }) | null;
  cow: string | null;
  moments: Record<string, HerdMoment[]>;
  /** Round numbers that completed (points applied). Optional for states saved before 2026-12-09. */
  completed?: number[];
  /** Periodic scoreboard: '1'…'5' completed rounds or 'never' (owner 2026-12-13). Optional for older saves. */
  scoreEvery?: string;
  scoreMs?: number;
  /** Score Check overlay open (view-only; never a phase). */
  scoreCheck?: boolean;
  exhausted: boolean;
}

export const HERD_SETTINGS = {
  scoring: { kind: 'enum', default: 'classic', options: ['classic', 'ranked'] },
  target: { kind: 'int', default: 8, min: 3, max: 20 },
  answerSeconds: { kind: 'seconds', default: 30, min: 10, max: 120, allowNoLimit: true, label: 'Answer timer', step: 5 },
  writeSeconds: { kind: 'seconds', default: 60, min: 20, max: 180, allowNoLimit: true, label: 'Write timer', step: 10 },
  options: { kind: 'int', default: 4, min: 2, max: 6 },
  pinkCow: { kind: 'bool', default: true },
  showExample: { kind: 'bool', default: true },
  // Score Check + periodic scoreboard (owner 2026-12-13): working default every 4 completed rounds
  ...scoreboardSettings('4', false),
} as const;

const MAX_ANSWER = 60;
const MAX_QUESTION = 160;

function detect(text: string): { language: Language | null; dir: 'ltr' | 'rtl' } {
  if (/[؀-ۿ]/.test(text)) return { language: 'ar', dir: 'rtl' };
  if (/[԰-֏]/.test(text)) return { language: 'hy', dir: 'ltr' };
  return { language: 'en', dir: 'ltr' };
}

/** HM-UI-10: eligible leaders tied at/above the target — result (incl. this round + the cow's move) · Cow Count. */
function tiedLeadNow(s: HerdState, scores: Readonly<Record<string, number>>): string[] {
  if (s.stage === 'reveal' && s.result) {
    const after: Record<string, number> = { ...scores };
    for (const [p, n] of Object.entries(s.result.awards)) after[p] = (after[p] ?? 0) + n;
    return herdTiedLeaders(after, s.target, s.result.cowTo ?? s.cow, s.pinkCow);
  }
  if (s.stage === 'scoreboard') return herdTiedLeaders(scores, s.target, s.cow, s.pinkCow);
  return [];
}

/** The merge controller: the admin player if playing, else the game's starter, else the reader. */
export function mergeController(s: HerdState): string {
  if (s.admin && s.players.includes(s.admin)) return s.admin;
  if (s.players.includes(s.starter)) return s.starter;
  return s.reader;
}

/** Current groups = automatic groups with the admin's merges applied (merged group keeps the first id). */
export function currentGroups(s: Pick<HerdState, 'baseGroups' | 'merges'>): AnswerGroup[] {
  const merged = new Map<string, string>(); // base id → head id
  for (const m of s.merges) for (const id of m) merged.set(id, m[0]!);
  const out = new Map<string, AnswerGroup>();
  for (const g of s.baseGroups) {
    const head = merged.get(g.id) ?? g.id;
    const cur = out.get(head);
    if (!cur) out.set(head, { id: head, answers: [...g.answers], members: [...g.members] });
    else {
      for (const a of g.answers) if (!cur.answers.includes(a)) cur.answers.push(a);
      cur.members.push(...g.members);
    }
  }
  return [...out.values()];
}

function drawOptions(s: HerdState, ctx: GameContext): HerdState {
  if (!ctx.content) return { ...s, stage: 'choosing', offers: [], exhausted: false };
  let deck = s.deck ?? newDeckState();
  for (const id of s.offers) deck = releaseDraw(deck, id) ?? deck;
  const r = drawCards(ctx.content, deck, { cardTypes: ['question'], count: s.optionCount, turnPlayer: s.reader }, ctx.rng);
  if (!r.ok) return { ...s, stage: 'choosing', deck: r.state, offers: [], exhausted: true };
  return { ...s, stage: 'choosing', deck: r.state, offers: r.draws.map((d) => d.drawId), exhausted: false };
}

/** The next round with the next reader (rotation advances exactly once per completed round). */
function nextRound(s: HerdState, ctx: GameContext): HerdState {
  const reader = nextReader(s, ctx.joinOrder);
  return drawOptions({ ...freshRound(s), reader, round: s.round + 1, skips: 0, scoreCheck: false }, ctx);
}

function freshRound(s: HerdState): HerdState {
  return { ...s, question: null, answers: [], noAnswer: [], baseGroups: [], merges: [], mergeRev: 0, result: null };
}

function resolveCustom(text: string, s: HerdState, ctx: GameContext): HerdQuestion {
  const parsed = parseTemplate(text);
  const snapPlayers = new Map((ctx.content?.players ?? []).map((p) => [p.id, p]));
  const lang = detect(text);
  let filled = text;
  if (parsed.slots.length) {
    const pool = shuffle([...s.players], ctx.rng);
    const players: Record<number, { names: { en: string; ar?: string | null; hy?: string | null }; pronoun: 'he' | 'she' }> = {};
    parsed.slots.forEach((slot, i) => {
      const id = pool[i % pool.length]!;
      const p = snapPlayers.get(id);
      players[slot] = p ? { names: p.names, pronoun: p.pronoun } : { names: { en: id }, pronoun: 'he' };
    });
    filled = fillTemplate(text, players, lang.language ?? 'en');
  }
  return { kind: 'custom', drawId: null, text: filled, language: lang.language, dir: lang.dir, translationAr: null };
}

function questionFromDraw(snap: ContentSnapshot | undefined, deck: DeckState, drawId: string): HerdQuestion | null {
  const rec = deck.draws[drawId];
  if (!rec) return null;
  void snap;
  return { kind: 'card', drawId, text: rec.display.text ?? '', language: rec.display.language, dir: rec.display.dir, translationAr: rec.display.translationAr?.text ?? null };
}

/**
 * The completed round's winning moments (owner 2026-12-09: the winner screens show the actual question
 * card + the player's winning answer). Idempotent per round: a round number that already has a moment
 * for a player is never recorded twice (refresh, reconnect, restart or a repeated action).
 */
export function recordMoments(s: HerdState): Record<string, HerdMoment[]> {
  const moments: Record<string, HerdMoment[]> = { ...s.moments };
  if (!s.result || (s.completed ?? []).includes(s.round)) return moments;
  for (const g of s.result.groups) {
    if (!g.points) continue;
    for (const m of g.members) {
      if ((moments[m] ?? []).some((x) => x.round === s.round)) continue;
      const answer = s.answers.find((x) => x.playerId === m)?.text ?? g.answers[0]!;
      moments[m] = [...(moments[m] ?? []), { id: `r${s.round}`, round: s.round, question: s.question?.text ?? '', dir: s.question?.dir ?? 'ltr', answer, others: g.members.length - 1, points: g.points }];
    }
  }
  return moments;
}

function nextReader(s: HerdState, joinOrder: readonly string[]): string {
  return nextInJoinOrder(joinOrder, s.reader, s.players) ?? s.players[0] ?? s.reader;
}

export const herdGame: GameModule<HerdState> = {
  key: 'herd',
  /** Live timer editing (2026-12-14): setting → the state field the phases read (applies from the next phase). */
  timerFields: { answerSeconds: 'answerTimer', writeSeconds: 'writeTimer' },
  settingsSpec: HERD_SETTINGS,
  minPlayers: MIN_PLAYERS.herd,
  adaptiveDefaults: (n) => ({ scoreboardEvery: scoreboardEveryFor(n) }),

  setup(ctx) {
    const players = [...ctx.players];
    const starter = ctx.starter && players.includes(ctx.starter) ? ctx.starter : players[0]!;
    const admin = ctx.adminPlayers?.find((a) => players.includes(a)) ?? null;
    return {
      stage: 'intro',
      round: 0,
      skips: 0,
      players,
      joinOrder: [...ctx.joinOrder],
      starter,
      reader: starter,
      admin,
      scoring: (ctx.settings.scoring as ScoringMode) ?? 'classic',
      target: Number(ctx.settings.target ?? 8),
      answerTimer: secondsToTimer(ctx.settings.answerSeconds ?? 30),
      writeTimer: secondsToTimer(ctx.settings.writeSeconds ?? 60),
      optionCount: Number(ctx.settings.options ?? 4),
      pinkCow: ctx.settings.pinkCow !== false,
      showExample: ctx.settings.showExample !== false,
      deck: ctx.content ? newDeckState() : null,
      offers: [],
      question: null,
      answers: [],
      noAnswer: [],
      baseGroups: [],
      merges: [],
      mergeRev: 0,
      result: null,
      cow: null,
      moments: {},
      completed: [],
      exhausted: false,
      scoreEvery: String(ctx.settings.scoreboardEvery ?? '4'),
      scoreMs: Number(ctx.settings.scoreboardSeconds ?? 10) * 1000,
      scoreCheck: false,
    };
  },

  checkSetup(ctx) {
    if (ctx.players.length < MIN_PLAYERS.herd) return 'notAllowed'; // owner 2026-12-13: minimum 3
    if (ctx.content && countDrawable(ctx.content, { cardTypes: ['question'] }) < 1) return 'contentExhausted';
    return null;
  },

  phase(s): PhaseInfo {
    const id = `r${s.round}.${s.skips}:${s.stage}`;
    switch (s.stage) {
      case 'intro':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.starter, roleHolder: s.starter };
      case 'choosing':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.reader };
      case 'writing':
        return { id, submitters: [s.reader], timer: s.writeTimer, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.reader };
      case 'answering':
        return { id, submitters: [...s.players], timer: s.answerTimer, addTimeAllowed: true, anonymous: false, nextBy: null, roleHolder: s.reader };
      case 'merging':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: mergeController(s) };
      case 'scoreboard':
        // periodic standings: advance by themselves; the reader may tap Continue sooner (optional)
        return { id, submitters: [], timer: s.scoreMs ?? 10_000, addTimeAllowed: false, anonymous: false, nextBy: s.reader, roleHolder: s.reader };
      default:
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.reader, roleHolder: s.reader };
    }
  },

  validateSubmission(s, _playerId, payload) {
    if (s.stage === 'answering') return typeof payload === 'string' && payload.trim().length > 0 && payload.trim().length <= MAX_ANSWER ? null : 'invalidPayload';
    if (s.stage === 'writing') {
      const q = (payload as { question?: unknown })?.question;
      if (typeof q !== 'string' || q.trim().length < 3 || q.trim().length > MAX_QUESTION) return 'invalidPayload';
      const parsed = parseTemplate(q);
      if (parsed.issues.length || parsed.slots.some((n) => n > s.players.length)) return 'invalidPayload';
      return null;
    }
    return 'wrongPhase';
  },

  onPhaseEnd(s, input, ctx) {
    if (s.stage === 'scoreboard') return { ok: true, state: nextRound(s, ctx) }; // the periodic standings ran their time
    if (s.stage === 'writing') {
      const entry = input.entries.find((e) => e.playerId === s.reader);
      const text = (entry?.payload as { question?: string } | undefined)?.question?.trim();
      // Owner-review default: a writing timeout with nothing written returns to the reader's options.
      if (!text) return { ok: true, state: { ...s, stage: 'choosing' } };
      return { ok: true, state: { ...freshRound(s), stage: 'answering', question: resolveCustom(text, s, ctx), offers: [] } };
    }
    if (s.stage === 'answering') {
      const answers = input.entries.filter((e) => typeof e.payload === 'string' && e.payload.trim()).map((e) => ({ playerId: e.playerId, text: (e.payload as string).trim().slice(0, MAX_ANSWER) }));
      const answered = new Set(answers.map((a) => a.playerId));
      return { ok: true, state: { ...s, stage: 'merging', answers, noAnswer: s.players.filter((p) => !answered.has(p)), baseGroups: groupAnswers(answers), merges: [], mergeRev: 0 } };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  onNext(s, ctx) {
    if (s.stage === 'intro') return { ok: true, state: drawOptions({ ...freshRound(s), round: 1 }, ctx) };
    if (s.stage === 'reveal' && s.result) {
      // The round COMPLETES here: scores, the pink cow and the winning moments are applied together,
      // exactly once per round (the stage guard + the round id make a repeated Next a no-op);
      // reaching the target ends the game (checkWinner).
      // Next round (owner 2026-12-13): ONE tap — straight into the next round, or first the periodic standings
      // when a checkpoint is due (they advance by themselves).
      const completed = [...new Set([...(s.completed ?? []), s.round])];
      const done: HerdState = { ...s, cow: s.result.cowTo ?? s.cow, moments: recordMoments(s), completed, scoreCheck: false };
      if (checkpointDue(s.scoreEvery ?? '4', completed.length)) return { ok: true, state: { ...done, stage: 'scoreboard' }, awards: s.result.awards };
      return { ok: true, state: nextRound(done, ctx), awards: s.result.awards };
    }
    if (s.stage === 'scoreboard') return { ok: true, state: nextRound(s, ctx) };
    return { ok: false, code: 'wrongPhase' };
  },

  handleAction(s, playerId, action, ctx) {
    const open = scoreCheckAction(action);
    if (open !== null) {
      // Score Check: the current reader, on a completed result only; view-only (no phase change)
      if (s.stage !== 'reveal' || !s.result) return { ok: false, code: 'wrongPhase' };
      if (playerId !== s.reader) return { ok: false, code: 'notYourTurn' };
      return { ok: true, state: { ...s, scoreCheck: open } };
    }
    const a = (action ?? {}) as { type?: string; drawId?: unknown; groups?: unknown; group?: unknown; rev?: unknown };
    if (s.stage === 'choosing') {
      if (playerId !== s.reader) return { ok: false, code: 'notYourTurn' };
      if (a.type === 'write') return { ok: true, state: { ...s, stage: 'writing' } };
      if (a.type === 'pick' && typeof a.drawId === 'string' && s.offers.includes(a.drawId) && s.deck && ctx.content) {
        const deck = pickDraw(ctx.content, s.deck, a.drawId);
        if (!deck) return { ok: false, code: 'stalePhase' };
        const question = questionFromDraw(ctx.content, deck, a.drawId);
        if (!question) return { ok: false, code: 'stalePhase' };
        return { ok: true, state: { ...freshRound(s), stage: 'answering', deck, offers: [], question } };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    if (s.stage === 'writing') {
      if (playerId !== s.reader) return { ok: false, code: 'notYourTurn' };
      if (a.type === 'backToOptions') return { ok: true, state: { ...s, stage: 'choosing' } };
      return { ok: false, code: 'invalidPayload' };
    }
    if (s.stage === 'merging') {
      if (playerId !== mergeController(s)) return { ok: false, code: 'notYourTurn' };
      if (a.rev !== s.mergeRev) return { ok: false, code: 'stalePhase' };
      const current = currentGroups(s);
      if (a.type === 'merge' && Array.isArray(a.groups)) {
        const ids = [...new Set(a.groups.filter((g): g is string => typeof g === 'string'))];
        if (ids.length < 2 || ids.some((id) => !current.some((g) => g.id === id))) return { ok: false, code: 'invalidPayload' };
        // expand merged heads into their base ids, then merge everything into one
        const expand = (id: string) => s.merges.find((m) => m[0] === id) ?? [id];
        const members = ids.flatMap(expand);
        const merges = [...s.merges.filter((m) => !ids.includes(m[0]!)), members];
        return { ok: true, state: { ...s, merges, mergeRev: s.mergeRev + 1 } };
      }
      if (a.type === 'split' && typeof a.group === 'string') {
        if (!s.merges.some((m) => m[0] === a.group)) return { ok: false, code: 'invalidPayload' };
        return { ok: true, state: { ...s, merges: s.merges.filter((m) => m[0] !== a.group), mergeRev: s.mergeRev + 1 } };
      }
      if (a.type === 'done') {
        const result = scoreRound(current, s.scoring);
        const cowFrom = s.cow;
        const cowTo = s.pinkCow && result.aloneOne && result.aloneOne !== s.cow ? result.aloneOne : null;
        // Winning moments are recorded together with the points (reveal → Next), never here: a round
        // skipped during the reveal is discarded and must leave no winning moment behind.
        return { ok: true, state: { ...s, stage: 'reveal', result: { ...result, cowFrom, cowTo }, mergeRev: s.mergeRev + 1 } };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    if (mode === 'timeoutRules') return s; // they stay in; missing answers simply sit the round out
    const players = s.players.filter((p) => p !== playerId);
    if (!players.length) return { ...s, players };
    let next: HerdState = { ...s, players };
    if (s.reader === playerId) {
      const reader = nextInJoinOrder(ctx.joinOrder, playerId, players) ?? players[0]!;
      next = { ...next, reader };
      // the private options / the half-written question belonged to the old reader → fresh options for the new one
      if (s.stage === 'choosing' || s.stage === 'writing') next = drawOptions(next, ctx);
    }
    return next;
  },

  skipRound(s, ctx) {
    // ⚙️ Skip round (approved rule): the UNFINISHED round is thrown away — nobody scores, no winning
    // moment — and the SAME reader gets fresh options.
    // Owner bug report 2026-12-09 (same reader twice + duplicate round key): on the scoreboard the round
    // is already COMPLETE (points and moments applied), so there is nothing to throw away — re-running
    // it with the same reader repeated a finished round. On the scoreboard Skip now starts the next
    // round with the next reader (the normal rotation, exactly once).
    if (s.stage === 'scoreboard') return nextRound(s, ctx);
    return drawOptions({ ...freshRound(s), skips: s.skips + 1, round: Math.max(1, s.round), scoreCheck: false }, ctx);
  },

  contentExhausted: (s) => s.exhausted,
  deck: (s) => s.deck,
  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],
  checkWinner(s, scores) {
    const w = herdWinner(scores, s.target, s.cow, s.pinkCow);
    return w ? { kind: 'winners', winners: [w] } : { kind: 'none' };
  },

  projectorView(s, scores) {
    const showQuestion = ['answering', 'merging', 'reveal'].includes(s.stage);
    const showScores = s.stage === 'reveal' || s.stage === 'scoreboard';
    return {
      herd: true,
      stage: s.stage,
      round: s.round,
      reader: s.reader,
      starter: s.starter,
      controller: mergeController(s),
      players: s.players,
      settings: { scoring: s.scoring, target: s.target, pinkCow: s.pinkCow, showExample: s.showExample, options: s.optionCount },
      cow: s.pinkCow ? s.cow : null,
      question: showQuestion && s.question ? { text: s.question.text, dir: s.question.dir, language: s.question.language } : null,
      answers: s.stage === 'merging' ? s.answers : [],
      noAnswer: s.stage === 'merging' || s.stage === 'reveal' ? s.noAnswer : [],
      groups: s.stage === 'merging' ? currentGroups(s) : [],
      result: s.stage === 'reveal' ? s.result : null,
      scores: showScores ? scores : null,
      nextReader: s.stage === 'scoreboard' || s.stage === 'reveal' ? nextReader(s, s.joinOrder) : null,
      finalScores: scores,
      // Score Check overlay: standings incl. this round's points (Herd applies them on Next round)
      scoreCheck: s.scoreCheck && s.stage === 'reveal' && s.result ? standings(s.players, scores, s.result.awards) : null,
      scoreEvery: s.scoreEvery ?? '4',
      // HM-UI-10: eligible leaders tied at/above the target after this round (result: incl. this round's cows + the
      // cow's move; Cow Count: the standings) → the projector explains why the game continues. Wording only.
      tiedLead: tiedLeadNow(s, scores),
      // public once revealed: every player's winning rounds (question + their answer) for the winner screen
      moments: s.moments,
    };
  },

  playerView(s, me) {
    const isReader = s.reader === me;
    const deck = s.deck;
    const base = {
      herd: true,
      stage: s.stage,
      round: s.round,
      reader: s.reader,
      isReader,
      isStarter: s.starter === me,
      canScoreCheck: s.stage === 'reveal' && !!s.result && isReader,
      scoreCheckOpen: !!s.scoreCheck && s.stage === 'reveal',
      controller: mergeController(s),
      isController: mergeController(s) === me,
      players: s.players,
      settings: { scoring: s.scoring, target: s.target, pinkCow: s.pinkCow, showExample: s.showExample, options: s.optionCount },
      hasCow: s.pinkCow && s.cow === me,
      cow: s.pinkCow ? s.cow : null,
      question: ['answering', 'merging', 'reveal'].includes(s.stage) && s.question ? s.question : null,
      // reader-only: the private options (never sent to anyone else)
      options:
        isReader && s.stage === 'choosing' && deck
          ? s.offers.map((id) => deck.draws[id]).filter(Boolean).map((r) => ({ drawId: r!.drawId, text: r!.display.text ?? '', dir: r!.display.dir, language: r!.display.language, translationAr: r!.display.translationAr?.text ?? null }))
          : [],
      exhausted: s.exhausted,
      noAnswer: s.noAnswer.includes(me),
      myResult:
        s.stage === 'reveal' && s.result
          ? (() => {
              const g = s.result.groups.find((x) => x.members.includes(me));
              return { answered: !!g, answer: s.answers.find((a) => a.playerId === me)?.text ?? null, groupSize: g?.members.length ?? 0, points: g?.points ?? 0, herd: !!g?.herd, cowToMe: s.result.cowTo === me, cowFromMe: s.result.cowFrom === me && !!s.result.cowTo };
            })()
          : null,
      merge:
        s.stage === 'merging' && mergeController(s) === me
          ? { rev: s.mergeRev, groups: currentGroups(s), merged: s.merges.map((m) => m[0]!) }
          : null,
      moments: s.moments[me] ?? [],
    };
    return base;
  },
};
