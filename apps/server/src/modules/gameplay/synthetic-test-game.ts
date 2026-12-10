import type { GameModule, SubmissionEntry } from '../engine';
import { nextInJoinOrder, secondsToTimer } from '../engine';

/**
 * SYNTHETIC "shared-controls test game" (Milestone 3, 2026-12-09). NOT one of the eight real games and
 * has no real rules or content — it only exercises the shared engine (timers, 3…2…1, pause/resume,
 * disconnects, role transfer, +30 s, edit-after-submit, Next, skip round, score edits, end game,
 * content exhaustion, winner, history). Registered ONLY when BB_SYNTHETIC_GAMES=1 with the synthetic
 * data set (never with real data, never in production) — see gameplay.module.ts. It borrows the slot of
 * a game that is NOT built yet because night history requires one of the eight keys; the menu labels it
 * TEST. Moved from `cah` to `hues` (Hues and Cues: not built yet, a starter game without teams — Wavelength results need a team name) on 2026-12-09, before the
 * real Cards Against Humanity module was registered; the module registry refuses duplicate keys.
 *
 * Shape: intro (judge taps Begin) → write (everyone but the judge, anonymous, timed, +30 s) →
 * result (judge taps Next) → next round with the next judge. First to `target` points wins.
 */
export interface SyntheticTestState {
  stage: 'intro' | 'write' | 'result';
  round: number;
  skips: number;
  judge: string;
  players: string[];
  answers: SubmissionEntry[];
  timedOut: string[];
  writeTimer: number | 'noLimit';
  target: number;
  /** Test switch: pretend the content ran out (laptop must Skip round or End game). */
  exhausted: boolean;
}

export const SYNTHETIC_TEST_GAME_KEY = 'hues' as const;

export const syntheticTestGame: GameModule<SyntheticTestState> = {
  key: SYNTHETIC_TEST_GAME_KEY,
  settingsSpec: {
    writeSeconds: { kind: 'seconds', default: 45, min: 10, max: 300, allowNoLimit: true },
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
      answers: [],
      timedOut: [],
      writeTimer: secondsToTimer(ctx.settings.writeSeconds ?? 45),
      target: Number(ctx.settings.target ?? 3),
      exhausted: false,
    };
  },
  phase(s) {
    if (s.stage === 'intro') return { id: 'intro', submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.judge, roleHolder: s.judge };
    if (s.stage === 'write') {
      return { id: `r${s.round}.${s.skips}:write`, submitters: s.players.filter((p) => p !== s.judge), timer: s.writeTimer, addTimeAllowed: true, anonymous: true, nextBy: null, roleHolder: s.judge };
    }
    return { id: `r${s.round}.${s.skips}:result`, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.judge, roleHolder: s.judge };
  },
  validateSubmission(_s, _p, payload) {
    return typeof payload === 'string' && payload.trim().length > 0 && payload.length <= 80 ? null : 'invalidPayload';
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
  handleAction(s, _playerId, action) {
    if ((action as { type?: string })?.type === 'simulateExhaustion' && s.stage !== 'intro') return { ok: true, state: { ...s, exhausted: true } };
    return { ok: false, code: 'invalidPayload' };
  },
  onPlayerLeft(s, playerId, mode, ctx) {
    const players = mode === 'timeoutRules' ? s.players : s.players.filter((p) => p !== playerId);
    const judge = s.judge === playerId ? (nextInJoinOrder(ctx.joinOrder, playerId, players.filter((p) => p !== playerId)) ?? s.judge) : s.judge;
    return { ...s, players, judge };
  },
  skipRound(s) {
    // same role holder, round thrown away, "fresh card" (here: the exhaustion flag clears)
    return { ...s, stage: 'write', skips: s.skips + 1, answers: [], timedOut: [], exhausted: false };
  },
  contentExhausted: (s) => s.exhausted,
  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],
  checkWinner(s, scores) {
    const values = Object.values(scores);
    const best = values.length ? Math.max(...values) : 0;
    if (best < s.target) return { kind: 'none' };
    return { kind: 'winners', winners: Object.keys(scores).filter((k) => scores[k] === best) };
  },
  projectorView(s, scores) {
    return {
      synthetic: true,
      stage: s.stage,
      round: s.round,
      judge: s.judge,
      target: s.target,
      scores,
      answers: s.stage === 'result' ? s.answers.map((a) => ({ text: a.payload, author: a.playerId })) : [],
      timedOut: s.stage === 'result' ? s.timedOut : [],
    };
  },
  playerView(s, playerId) {
    return { synthetic: true, stage: s.stage, round: s.round, judge: s.judge, isJudge: s.judge === playerId, target: s.target };
  },
};
