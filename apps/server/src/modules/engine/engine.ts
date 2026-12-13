import type { DisconnectChoice, EndGameMode, KickScope, RejectionCode } from '@board-batikh/shared';
import type { ContentSnapshot } from '../selection/types';
import type { GameContext, GameModule, PhaseInfo, SubmissionEntry } from './contract';
import { shuffle, type Rng } from './random';
import { checkSetting, secondsToTimer, type SettingsValues } from './settings';
import { addTime, isExpired, pauseTimer, remainingMs, resumeTimer, startTimer, type TimerState } from './timer';

/**
 * Shared game engine (design.md Topic 2, 5, 6). Handles ONCE for every game:
 * timers (+ No limit), pause/resume, 3…2…1 early finish, edit-after-submit, Next, +30s,
 * disconnect pause + 3 choices, kick/leave, end game (Leader wins / Cancel), score edits with
 * instant win check, anonymous shuffle, and crash-resume state.
 *
 * Pure reducer: `dispatch(module, live, command, deps)` → new LiveGame. JSON-serializable so the
 * whole thing can be saved to LiveState after every action. Server-only.
 */

export interface EngineSettings {
  /** Allow edits after submit (night default, game override). Default off. */
  allowEdits: boolean;
  /** "3…2…1" length when everyone submitted / after Next. */
  countdownMs: number;
  /** "+30s" amount. */
  addTimeMs: number;
}

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = { allowEdits: false, countdownMs: 3000, addTimeMs: 30_000 };

/**
 * contentExhausted (approved 2026-12-08): no valid round can proceed with the eligible content.
 * Only the laptop host continues it (⚙️ Skip round = fresh attempt, or End game); phones cannot Resume
 * while the game still reports exhaustion.
 */
export type PauseReason = 'host' | 'settingsOpen' | 'crashRecovery' | 'disconnect' | 'contentExhausted';

/** Server-only facts about this playthrough, kept with the saved game (crash recovery rebuilds content from them). */
export interface GameMeta {
  night: string;
  playthrough: string;
  /** Selected packs (content games), as validated at setup. */
  packs?: { pack: string; tones?: string[] }[];
}

export interface DisconnectPopup {
  playerId: string;
  /** Held a key role when they dropped (role passes on if the group continues). */
  roleHolder: boolean;
  /** Someone tapped "Wait". */
  waiting: boolean;
}

export interface FinishedInfo {
  winners: string[];
  cancelled: boolean;
  reason: 'won' | 'leaderWins' | 'cancelled';
}

export interface LiveGame<S = unknown> {
  gameKey: string;
  engine: EngineSettings;
  settings: SettingsValues;
  /** Players who started this game, join order. */
  players: string[];
  joinOrder: string[];
  starter: string | null;
  state: S;
  phaseId: string;
  timer: TimerState;
  paused: { reason: PauseReason } | null;
  disconnects: DisconnectPopup[];
  countdown: { endsAt: number; pending: 'phaseEnd' | 'next' } | null;
  /** Submissions keyed by player — always stored in canonical (sorted) key order, never arrival order. */
  submissions: Record<string, unknown>;
  drafts: Record<string, unknown>;
  editing: string[];
  addTimeUsed: boolean;
  /** Recent request ids of live timer additions (2026-12-14): a repeated delivery of the same action never adds twice. */
  recentRequests?: string[];
  scores: Record<string, number>;
  /** Skipped/kicked/left — out of this game. */
  excluded: string[];
  /** Disconnected with "continue with timeout rules" — still in the game, timeout rules apply. */
  absent: string[];
  finished: FinishedInfo | null;
  /** Night + playthrough (+ packs) — absent in engine-only tests. */
  meta?: GameMeta;
  updatedAt: number;
  version: number;
}

/** host = laptop /host + ⚙️; player = a phone; system = the server itself (ticks, connection events). */
export type Actor = { kind: 'host' } | { kind: 'player'; playerId: string } | { kind: 'system' };

/**
 * `phaseId` (optional on phase-bound phone commands): the phase the phone was looking at. When it no
 * longer matches, the command is refused as `stalePhase` (double taps, slow networks, old screens).
 */
export type EngineCommand =
  | { type: 'pause'; reason?: 'host' | 'settingsOpen' }
  | { type: 'resume' }
  | { type: 'draft'; payload: unknown; phaseId?: string }
  | { type: 'submit'; payload: unknown; phaseId?: string }
  | { type: 'edit'; phaseId?: string }
  | { type: 'addTime'; phaseId?: string }
  | { type: 'next'; phaseId?: string }
  | { type: 'gameAction'; action: unknown; phaseId?: string }
  | { type: 'disconnectChoice'; choice: DisconnectChoice }
  | { type: 'editScore'; scoreKey: string; delta: number }
  | { type: 'skipRound'; phaseId?: string }
  | { type: 'endGame'; mode: EndGameMode; phaseId?: string }
  /** Live timer editing (owner 2026-12-14; laptop + designated admin phone): a 'seconds' setting for the NEXT phases. */
  | { type: 'setTimer'; key: string; value: number | 'noLimit' }
  /** Live timer editing: add the engine's add-time amount to the CURRENT timed phase (idempotent by requestId). */
  | { type: 'manageAddTime'; requestId: string; phaseId?: string }
  | { type: 'kick'; playerId: string; scope: KickScope }
  | { type: 'leave' }
  /** Connection events (sent by the realtime layer, not by users). */
  | { type: 'disconnected'; playerId: string }
  | { type: 'reconnected'; playerId: string }
  /** Clock tick: timer expiry and countdown completion. */
  | { type: 'tick' };

export interface EngineDeps {
  now: number;
  rng: Rng;
  /** Server-only content snapshot (rebuilt from the database after a crash; the deck state lives in the game state). */
  content?: ContentSnapshot;
}

export type EngineEffect = { type: 'removeFromNight'; playerId: string } | { type: 'gameFinished'; finished: FinishedInfo };

export type DispatchResult<S> =
  | { ok: true; live: LiveGame<S>; effects: EngineEffect[] }
  | { ok: false; code: RejectionCode; live: LiveGame<S> };

// Owner 2026-12-14: Pause is also a phone command (any player in the game); skip / end / timer management
// arrive as host actions — from the laptop, or from the designated admin phone after the realtime layer has
// verified the admin player against the database (never a client flag).
const HOST_ONLY = new Set<EngineCommand['type']>(['editScore', 'skipRound', 'endGame', 'kick', 'setTimer', 'manageAddTime']);
const HOST_OR_PLAYER = new Set<EngineCommand['type']>(['pause']);
const SYSTEM = new Set<EngineCommand['type']>(['disconnected', 'reconnected', 'tick']);

// ============================================================================ creation

export function createLiveGame<S>(
  module: GameModule<S>,
  input: {
    players: string[];
    joinOrder: string[];
    starter: string | null;
    settings: SettingsValues;
    engine?: Partial<EngineSettings>;
    meta?: GameMeta;
    adminPlayers?: readonly string[];
    isTest?: boolean;
    teams?: { name: string; members: string[] }[];
  },
  deps: EngineDeps,
): LiveGame<S> {
  const ctx: GameContext = { now: deps.now, rng: deps.rng, settings: input.settings, players: input.players, joinOrder: input.joinOrder, ...(deps.content ? { content: deps.content } : {}) };
  const state = module.setup({ ...ctx, starter: input.starter, ...(input.adminPlayers ? { adminPlayers: input.adminPlayers } : {}), ...(input.isTest !== undefined ? { isTest: input.isTest } : {}), ...(input.teams ? { teams: input.teams } : {}) });
  const scores = Object.fromEntries(module.scoreKeys(state).map((key) => [key, 0]));
  const live: LiveGame<S> = {
    gameKey: module.key,
    engine: { ...DEFAULT_ENGINE_SETTINGS, ...input.engine },
    settings: input.settings,
    players: [...input.players],
    joinOrder: [...input.joinOrder],
    starter: input.starter,
    state,
    phaseId: '',
    timer: { kind: 'none' },
    paused: null,
    disconnects: [],
    countdown: null,
    submissions: {},
    drafts: {},
    editing: [],
    addTimeUsed: false,
    scores,
    excluded: [],
    absent: [],
    finished: null,
    ...(input.meta ? { meta: input.meta } : {}),
    updatedAt: deps.now,
    version: 0,
  };
  enterPhase(module, live, deps.now, true);
  checkExhausted(module, live, deps.now);
  return live;
}

// ============================================================================ helpers

function clone<S>(live: LiveGame<S>): LiveGame<S> {
  return structuredClone(live);
}

function sortedRecord(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
}

function inGame(live: LiveGame, playerId: string): boolean {
  return live.players.includes(playerId) && !live.excluded.includes(playerId);
}

export function activePlayers(live: LiveGame): string[] {
  return live.players.filter((p) => !live.excluded.includes(p));
}

function contextOf(live: LiveGame, deps: EngineDeps): GameContext {
  return { now: deps.now, rng: deps.rng, settings: live.settings, players: activePlayers(live), joinOrder: live.joinOrder, submitted: Object.keys(live.submissions), scores: { ...live.scores }, ...(deps.content ? { content: deps.content } : {}) };
}

/** Submitters who still count for "everyone submitted" (not excluded, not absent). */
function requiredSubmitters(live: LiveGame, info: PhaseInfo): string[] {
  return info.submitters.filter((p) => !live.excluded.includes(p) && !live.absent.includes(p));
}

function allSubmitted(live: LiveGame, info: PhaseInfo): boolean {
  const required = requiredSubmitters(live, info);
  return required.length > 0 && live.editing.length === 0 && required.every((p) => p in live.submissions);
}

/** Starts a fresh phase when the game moved to a new phase id (or when forced). */
function enterPhase<S>(module: GameModule<S>, live: LiveGame<S>, now: number, force = false): LiveGame<S> {
  if (live.finished) return live;
  const info = module.phase(live.state);
  if (!force && info.id === live.phaseId) return live;
  live.phaseId = info.id;
  live.submissions = {};
  live.drafts = {};
  live.editing = [];
  live.addTimeUsed = false;
  live.countdown = null;
  live.timer = startTimer(info.timer, now);
  if (live.paused) live.timer = pauseTimer(live.timer, now);
  return live;
}

function maybeStartCountdown<S>(module: GameModule<S>, live: LiveGame<S>, now: number): void {
  if (live.paused || live.countdown || live.finished) return;
  if (allSubmitted(live, module.phase(live.state))) live.countdown = { endsAt: now + live.engine.countdownMs, pending: 'phaseEnd' };
}

function checkWinner<S>(module: GameModule<S>, live: LiveGame<S>, effects: EngineEffect[]): void {
  if (live.finished) return;
  const result = module.checkWinner(live.state, live.scores);
  if (result.kind === 'winners') finish(live, { winners: result.winners, cancelled: false, reason: 'won' }, effects);
}

function finish(live: LiveGame, info: FinishedInfo, effects: EngineEffect[]): void {
  live.finished = info;
  live.countdown = null;
  live.paused = null;
  live.timer = { kind: 'none' };
  live.disconnects = [];
  effects.push({ type: 'gameFinished', finished: info });
}

function applyGameResult<S>(
  module: GameModule<S>,
  live: LiveGame<S>,
  result: { ok: true; state: S; awards?: Record<string, number> },
  now: number,
  effects: EngineEffect[],
): void {
  live.state = result.state;
  for (const [key, delta] of Object.entries(result.awards ?? {})) live.scores[key] = (live.scores[key] ?? 0) + delta;
  checkWinner(module, live, effects);
  enterPhase(module, live, now);
  checkExhausted(module, live, now);
  maybeStartCountdown(module, live, now);
}

/** Content exhaustion → pause for the laptop host (never silently continues, never relaxes rules). */
function checkExhausted<S>(module: GameModule<S>, live: LiveGame<S>, now: number): void {
  if (live.finished || !module.contentExhausted?.(live.state)) return;
  if (live.paused?.reason !== 'contentExhausted') pause(live, 'contentExhausted', now);
}

/** Ends the phase: drafts are auto-submitted on timeout; anonymous entries are shuffled. */
function completePhase<S>(module: GameModule<S>, live: LiveGame<S>, reason: 'allSubmitted' | 'timer', deps: EngineDeps, effects: EngineEffect[]): RejectionCode | null {
  const info = module.phase(live.state);
  const submitters = info.submitters.filter((p) => !live.excluded.includes(p));
  const entries: SubmissionEntry[] = [];
  const missing: string[] = [];
  for (const playerId of submitters) {
    if (playerId in live.submissions) entries.push({ playerId, payload: live.submissions[playerId] });
    else if (reason === 'timer' && playerId in live.drafts && live.drafts[playerId] != null) {
      entries.push({ playerId, payload: live.drafts[playerId] }); // auto-submit what's there
    } else missing.push(playerId);
  }
  const ordered = info.anonymous ? shuffle(entries, deps.rng) : entries;
  live.countdown = null;
  const result = module.onPhaseEnd(live.state, { reason, entries: ordered, missing }, contextOf(live, deps));
  if (!result.ok) return result.code;
  // Force a fresh phase even if the game kept the same id (submissions must not leak into the next one).
  live.phaseId = '';
  applyGameResult(module, live, result, deps.now, effects);
  return null;
}

function removePlayer<S>(module: GameModule<S>, live: LiveGame<S>, playerId: string, mode: 'skip' | 'left', deps: EngineDeps, effects: EngineEffect[]): void {
  if (!live.excluded.includes(playerId)) live.excluded.push(playerId);
  live.absent = live.absent.filter((p) => p !== playerId);
  live.disconnects = live.disconnects.filter((d) => d.playerId !== playerId);
  live.editing = live.editing.filter((p) => p !== playerId);
  delete live.submissions[playerId];
  delete live.drafts[playerId];
  const before = module.phase(live.state).id;
  live.state = module.onPlayerLeft(live.state, playerId, mode, contextOf(live, deps));
  if (module.phase(live.state).id !== before) enterPhase(module, live, deps.now);
  checkWinner(module, live, effects);
  checkExhausted(module, live, deps.now);
  maybeStartCountdown(module, live, deps.now);
}

function pause(live: LiveGame, reason: PauseReason, now: number): void {
  // Approved 2026-12-08: a pause cancels any countdown. The all-submitted countdown restarts on Resume
  // (maybeStartCountdown); a Next countdown must be requested again.
  live.countdown = null;
  live.timer = pauseTimer(live.timer, now);
  live.paused = { reason };
}

function unpause<S>(module: GameModule<S>, live: LiveGame<S>, now: number): void {
  if (module.contentExhausted?.(live.state)) {
    live.paused = { reason: 'contentExhausted' }; // no path around the host's decision
    return;
  }
  live.paused = null;
  live.timer = resumeTimer(live.timer, now);
  maybeStartCountdown(module, live, now);
}

// ============================================================================ dispatch

export function dispatch<S>(module: GameModule<S>, current: LiveGame<S>, actor: Actor, command: EngineCommand, deps: EngineDeps): DispatchResult<S> {
  const reject = (code: RejectionCode): DispatchResult<S> => ({ ok: false, code, live: current });

  // --- who may send what
  if (SYSTEM.has(command.type)) {
    if (actor.kind !== 'system') return reject('notAllowed'); // only the server itself
  } else if (HOST_ONLY.has(command.type)) {
    if (actor.kind !== 'host') return reject('notAllowed');
  } else if (HOST_OR_PLAYER.has(command.type)) {
    if (actor.kind === 'system') return reject('notAllowed');
    if (actor.kind === 'player' && !inGame(current, actor.playerId)) return reject('notInGame');
  } else {
    if (actor.kind !== 'player') return reject('wrongDevice');
    if (!inGame(current, actor.playerId)) return reject('notInGame');
  }
  if (current.finished && command.type !== 'tick') return reject('noActiveGame');

  // Phone commands tied to a phase: refuse ones meant for a phase that already ended.
  const expectedPhase = (command as { phaseId?: unknown }).phaseId;
  if (expectedPhase !== undefined && expectedPhase !== current.phaseId) return reject('stalePhase');

  const live = clone(current);
  const effects: EngineEffect[] = [];
  const now = deps.now;
  const playerId = actor.kind === 'player' ? actor.playerId : null;
  const info = module.phase(live.state);
  // The server's deadline is final: once the phase timer has run out, nothing more is accepted
  // for this phase — the pending tick closes it (drafts already saved are auto-submitted).
  const timeUp = isExpired(live.timer, now) && !live.countdown;

  switch (command.type) {
    case 'tick': {
      if (live.finished || live.paused) return reject('notAllowed');
      if (live.countdown && now >= live.countdown.endsAt) {
        if (live.countdown.pending === 'phaseEnd') {
          const code = completePhase(module, live, 'allSubmitted', deps, effects);
          if (code) return reject(code);
        } else {
          live.countdown = null;
          const result = module.onNext(live.state, contextOf(live, deps));
          if (!result.ok) return reject(result.code);
          applyGameResult(module, live, result, now, effects);
        }
      } else if (!live.countdown && isExpired(live.timer, now)) {
        const code = completePhase(module, live, 'timer', deps, effects);
        if (code) return reject(code);
      } else {
        return reject('notAllowed'); // nothing due
      }
      break;
    }

    case 'pause': {
      // already paused → harmless no-op (double taps, two phones, the laptop drawer)
      if (!live.paused) pause(live, actor.kind === 'player' ? 'host' : command.reason ?? 'host', now);
      break;
    }

    case 'setTimer': {
      // Future phases only: the running countdown is never restarted; a phase without a timer never gets one.
      const spec = module.settingsSpec[command.key];
      if (!spec || spec.kind !== 'seconds') return reject('invalidPayload');
      const checked = checkSetting(module.settingsSpec, command.key, command.value);
      if (!checked.ok) return reject('invalidPayload');
      const field = module.timerFields?.[command.key];
      if (!field) return reject('invalidPayload'); // this game cannot change that timer live
      if (live.settings[command.key] === checked.value) return reject('alreadyTaken');
      live.settings = { ...live.settings, [command.key]: checked.value };
      live.state = { ...(live.state as object), [field]: secondsToTimer(checked.value) } as S;
      break;
    }

    case 'manageAddTime': {
      const seen = live.recentRequests ?? [];
      if (seen.includes(command.requestId)) return reject('alreadyTaken');
      if (live.countdown) return reject('addTimeNotAvailable');
      if (live.timer.kind !== 'running' && live.timer.kind !== 'paused') return reject('addTimeNotAvailable');
      if (timeUp) return reject('timeUp'); // never reopen an expired phase
      live.timer = addTime(live.timer, live.engine.addTimeMs);
      live.recentRequests = [...seen, command.requestId].slice(-20);
      break;
    }

    case 'resume': {
      if (!live.paused) return reject('notAllowed');
      if (live.disconnects.length > 0) return reject('notAllowed'); // the disconnect popup needs a choice
      if (live.paused.reason === 'contentExhausted') return reject('contentExhausted'); // laptop host decides
      unpause(module, live, now);
      break;
    }

    case 'draft': {
      if (timeUp) return reject('timeUp');
      if (!info.submitters.includes(playerId!)) return reject('wrongPhase');
      if (playerId! in live.submissions) return reject('alreadySubmitted');
      live.drafts[playerId!] = command.payload;
      break;
    }

    case 'submit': {
      if (live.paused) return reject('paused');
      if (info.submitters.length === 0) return reject('wrongPhase');
      if (!info.submitters.includes(playerId!)) return reject('notYourTurn');
      if (playerId! in live.submissions) return reject('alreadySubmitted');
      if (live.countdown) return reject('wrongPhase');
      if (timeUp) return reject('timeUp');
      const invalid = module.validateSubmission(live.state, playerId!, command.payload, contextOf(live, deps));
      if (invalid) return reject(invalid);
      live.submissions = sortedRecord({ ...live.submissions, [playerId!]: command.payload });
      delete live.drafts[playerId!];
      live.editing = live.editing.filter((p) => p !== playerId);
      live.absent = live.absent.filter((p) => p !== playerId);
      maybeStartCountdown(module, live, now);
      break;
    }

    case 'edit': {
      if (!live.engine.allowEdits) return reject('editNotAllowed');
      if (!(playerId! in live.submissions)) return reject('wrongPhase');
      if (live.countdown || allSubmitted(live, info)) return reject('editNotAllowed'); // everyone's in
      if (timeUp) return reject('timeUp');
      const left = remainingMs(live.timer, now);
      if (left !== null && left <= 0) return reject('editNotAllowed');
      live.drafts[playerId!] = live.submissions[playerId!];
      const { [playerId!]: _removed, ...rest } = live.submissions;
      live.submissions = rest;
      live.editing = [...live.editing, playerId!].sort();
      break;
    }

    case 'addTime': {
      if (!info.addTimeAllowed || (live.timer.kind !== 'running' && live.timer.kind !== 'paused')) return reject('addTimeNotAvailable');
      if (live.addTimeUsed) return reject('timeAlreadyAdded');
      live.timer = addTime(live.timer, live.engine.addTimeMs);
      live.addTimeUsed = true;
      break;
    }

    case 'next': {
      if (info.nextBy === null) return reject('wrongPhase');
      if (info.nextBy !== 'anyone' && info.nextBy !== playerId) return reject('notYourTurn');
      if (live.paused) return reject('paused');
      if (live.countdown) return reject('alreadyTaken');
      // Owner correction 2026-12-09: manual Next transitions are IMMEDIATE (no 3…2…1) unless the game's
      // phase explicitly asks for a countdown. The 3…2…1 stays for "everyone submitted".
      if (info.nextCountdown) {
        live.countdown = { endsAt: now + live.engine.countdownMs, pending: 'next' };
        break;
      }
      const result = module.onNext(live.state, contextOf(live, deps));
      if (!result.ok) return reject(result.code);
      applyGameResult(module, live, result, now, effects);
      break;
    }

    case 'gameAction': {
      if (live.paused) return reject('paused');
      const result = module.handleAction(live.state, playerId!, command.action, contextOf(live, deps));
      if (!result.ok) return reject(result.code);
      applyGameResult(module, live, result, now, effects);
      break;
    }

    case 'disconnected': {
      const id = command.playerId;
      if (!inGame(live, id) || live.absent.includes(id) || live.disconnects.some((d) => d.playerId === id)) return reject('notAllowed');
      live.disconnects.push({ playerId: id, roleHolder: info.roleHolder === id, waiting: false });
      pause(live, 'disconnect', now);
      break;
    }

    case 'reconnected': {
      const id = command.playerId;
      const hadPopup = live.disconnects.some((d) => d.playerId === id);
      live.absent = live.absent.filter((p) => p !== id); // "timeout rules" players rejoin immediately
      if (hadPopup) {
        live.disconnects = live.disconnects.filter((d) => d.playerId !== id);
        // Approved 2026-12-08: the popup is resolved once every missing player is back, but the game
        // stays paused until someone taps Resume.
        if (live.disconnects.length === 0 && live.paused?.reason === 'disconnect') live.paused = { reason: 'host' };
      }
      break;
    }

    case 'disconnectChoice': {
      const popup = live.disconnects[0];
      if (!popup) return reject('notAllowed');
      if (live.disconnects.some((d) => d.playerId === playerId)) return reject('notAllowed');
      if (command.choice === 'wait') {
        if (popup.waiting) return reject('alreadyTaken');
        popup.waiting = true;
        break;
      }
      live.disconnects.shift();
      if (command.choice === 'skip') {
        removePlayer(module, live, popup.playerId, 'skip', deps, effects);
      } else {
        live.absent.push(popup.playerId);
        const before = module.phase(live.state).id;
        live.state = module.onPlayerLeft(live.state, popup.playerId, 'timeoutRules', contextOf(live, deps));
        if (module.phase(live.state).id !== before) enterPhase(module, live, now);
        checkExhausted(module, live, now);
      }
      if (live.disconnects.length === 0 && !live.finished) unpause(module, live, now); // "continue"
      break;
    }

    case 'leave': {
      removePlayer(module, live, playerId!, 'left', deps, effects);
      effects.push({ type: 'removeFromNight', playerId: playerId! });
      if (live.disconnects.length === 0 && live.paused?.reason === 'disconnect') unpause(module, live, now);
      break;
    }

    case 'kick': {
      if (!inGame(live, command.playerId)) return reject('notInGame');
      removePlayer(module, live, command.playerId, 'left', deps, effects);
      if (command.scope === 'night') effects.push({ type: 'removeFromNight', playerId: command.playerId });
      break;
    }

    case 'editScore': {
      if (!(command.scoreKey in live.scores) || !Number.isInteger(command.delta)) return reject('invalidPayload');
      live.scores[command.scoreKey] = (live.scores[command.scoreKey] ?? 0) + command.delta;
      checkWinner(module, live, effects); // reaching the target ends the game right away
      break;
    }

    case 'skipRound': {
      live.state = module.skipRound(live.state, contextOf(live, deps));
      enterPhase(module, live, now, true);
      if (live.paused?.reason === 'contentExhausted' && !module.contentExhausted?.(live.state)) {
        live.paused = { reason: 'host' }; // a fresh round is possible again: anyone may Resume
      }
      checkExhausted(module, live, now);
      break;
    }

    case 'endGame': {
      if (command.mode === 'cancel') {
        finish(live, { winners: [], cancelled: true, reason: 'cancelled' }, effects);
      } else {
        const values = Object.values(live.scores);
        const best = values.length ? Math.max(...values) : 0;
        const leaders = Object.keys(live.scores).filter((k) => live.scores[k] === best);
        // Approved 2026-12-08: "Leader wins" gives tied leaders a shared win (normal completion uses
        // each game's own tiebreaker rules via checkWinner).
        const winners = [...new Set(leaders.flatMap((k) => module.membersOf(live.state, k)))];
        finish(live, { winners, cancelled: false, reason: 'leaderWins' }, effects);
      }
      break;
    }
  }

  live.updatedAt = now;
  live.version += 1;
  return { ok: true, live, effects };
}

// ============================================================================ crash resume

/** After a crash/restart the game comes back PAUSED at the exact moment, remaining time kept. */
export function restoreAfterCrash<S>(saved: LiveGame<S>, module?: GameModule<S>): LiveGame<S> {
  const live = clone(saved);
  if (live.finished) return live;
  if (live.timer.kind === 'running') live.timer = { kind: 'paused', remainingMs: Math.max(0, live.timer.endsAt - live.updatedAt) };
  live.countdown = null;
  live.paused = { reason: 'crashRecovery' };
  // In-memory data (What Do You Meme temporary uploads) did not survive the restart: the game adjusts;
  // a changed phase starts fresh (its timer paused until Resume).
  if (module?.recovered) {
    const state = module.recovered(live.state);
    if (state !== live.state) {
      live.state = state;
      enterPhase(module, live, live.updatedAt);
    }
  }
  live.version += 1; // a new state: saved as a NEWER version (live-state saves only accept newer versions)
  return live;
}

/** Next moment the engine needs a `tick` (timer end or countdown end), or null. */
export function nextDeadline(live: LiveGame): number | null {
  if (live.finished || live.paused) return null;
  if (live.countdown) return live.countdown.endsAt;
  if (live.timer.kind === 'running') return live.timer.endsAt;
  return null;
}
