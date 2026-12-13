/**
 * SYNTHETIC test game — exercises the shared engine only. NOT one of the 8 real games and has no
 * real rules. Shape: intro (starter taps Begin) → write (everyone but the judge, anonymous, timed,
 * +30s allowed) → result (judge taps Next) → next round with the next judge.
 */
import type { GameModule, SubmissionEntry } from '../../src/modules/engine';
import { nextInJoinOrder, secondsToTimer } from '../../src/modules/engine';

export interface SampleState {
  stage: 'intro' | 'write' | 'result';
  round: number;
  skips: number;
  judge: string;
  players: string[];
  /** Each player's private word — only that player's phone may see it. */
  secrets: Record<string, string>;
  /** Server-only secret, never in any view. */
  serverSecret: string;
  /** Anonymous answers in reveal order (engine-shuffled). Authors stay server-side until the result. */
  answers: SubmissionEntry[];
  timedOut: string[];
  writeTimer: number | 'noLimit';
}

export const sampleGame: GameModule<SampleState> = {
  key: 'cah', // any key; the engine does not care
  timerFields: { writeSeconds: 'writeTimer' },
  settingsSpec: {
    writeSeconds: { kind: 'seconds', default: 60, min: 10, max: 300, allowNoLimit: true },
    target: { kind: 'int', default: 3, min: 1, max: 10 },
  },

  setup(ctx) {
    const players = [...ctx.players];
    return {
      stage: 'intro',
      round: 0,
      skips: 0,
      judge: ctx.starter ?? players[0]!,
      players,
      secrets: Object.fromEntries(players.map((p) => [p, `SECRET-${p}`])),
      serverSecret: 'SERVER-ONLY-SECRET',
      answers: [],
      timedOut: [],
      writeTimer: secondsToTimer(ctx.settings.writeSeconds ?? 60),
    };
  },

  phase(s) {
    if (s.stage === 'intro') return { id: 'intro', submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.judge, roleHolder: s.judge };
    if (s.stage === 'write') {
      return {
        id: `r${s.round}.${s.skips}:write`,
        submitters: s.players.filter((p) => p !== s.judge),
        timer: s.writeTimer,
        addTimeAllowed: true,
        anonymous: true,
        nextBy: null,
        roleHolder: s.judge,
      };
    }
    return { id: `r${s.round}:result`, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.judge, roleHolder: s.judge };
  },

  validateSubmission(_s, _p, payload) {
    return typeof payload === 'string' && payload.trim().length > 0 && payload.length <= 100 ? null : 'invalidPayload';
  },

  onPhaseEnd(s, input) {
    const awards: Record<string, number> = {};
    for (const entry of input.entries) awards[entry.playerId] = 1;
    return { ok: true, state: { ...s, stage: 'result', answers: input.entries, timedOut: input.missing }, awards };
  },

  onNext(s, ctx) {
    if (s.stage === 'intro') return { ok: true, state: { ...s, stage: 'write', round: 1 } };
    if (s.stage === 'result') {
      const judge = nextInJoinOrder(ctx.joinOrder, s.judge, s.players) ?? s.judge;
      return { ok: true, state: { ...s, stage: 'write', round: s.round + 1, skips: 0, judge, answers: [], timedOut: [] } };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  handleAction(s, playerId, action) {
    if ((action as { type?: string })?.type !== 'peek') return { ok: false, code: 'invalidPayload' };
    return playerId === s.judge ? { ok: true, state: s } : { ok: false, code: 'notYourTurn' };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    const players = mode === 'timeoutRules' ? s.players : s.players.filter((p) => p !== playerId);
    const judge = s.judge === playerId ? (nextInJoinOrder(ctx.joinOrder, playerId, players.filter((p) => p !== playerId)) ?? s.judge) : s.judge;
    return { ...s, players, judge };
  },

  skipRound(s) {
    return { ...s, stage: 'write', skips: s.skips + 1, answers: [], timedOut: [] };
  },

  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],

  checkWinner(s, scores) {
    const target = 3;
    const best = Math.max(...Object.values(scores));
    if (best < target) return { kind: 'none' };
    return { kind: 'winners', winners: Object.keys(scores).filter((k) => scores[k] === best) };
  },

  projectorView(s) {
    return {
      stage: s.stage,
      round: s.round,
      judge: s.judge,
      answerCount: s.answers.length,
      answers: s.stage === 'result' ? s.answers.map((a) => ({ text: a.payload, author: a.playerId })) : [],
    };
  },

  playerView(s, playerId) {
    return { stage: s.stage, round: s.round, judge: s.judge, isJudge: s.judge === playerId, mySecret: s.secrets[playerId] };
  },

  adminExtras: () => ({ adminOnly: true }),
};
