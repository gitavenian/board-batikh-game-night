import type { DisconnectChoice, GameKey, RejectionCode } from '@board-batikh/shared';
import type { ContentSnapshot, DeckState } from '../selection/types';
import type { Rng } from './random';
import type { SettingsSpec, SettingsValues, SettingValue } from './settings';
import type { TimerSetting } from './timer';

/**
 * Engine contract — what every game module provides (design.md Topic 5).
 * Game modules are pure: (state, input) → new state. They never touch sockets, the database
 * or the clock directly. All of this runs only on the server.
 */

export interface GameContext {
  now: number;
  rng: Rng;
  settings: SettingsValues;
  /** Players in this game, in join order. */
  players: readonly string[];
  /** Full join order tonight (for passing roles on). */
  joinOrder: readonly string[];
  /**
   * Server-only content snapshot for this playthrough (shared content selection, 2026-12-08).
   * Modules draw from it with the pure deck functions and keep the DeckState in their own state.
   * Absent for games without content (Hues) and in engine tests that need none.
   */
  content?: ContentSnapshot;
  /** Players who have submitted in the current phase (public ✓ — e.g. CAH: no hand swap after submitting). */
  submitted?: readonly string[];
  /** Current scores incl. ⚙️ edits (read-only — e.g. Sounds Fishy decides "winner or tiebreak" after the last round). */
  scores?: Readonly<Record<string, number>>;
}

export interface SetupContext extends GameContext {
  /** Rotating starter (null for Quiplash / Wavelength). */
  starter: string | null;
  /** Designated admin player(s) among tonight's members (Herd merge check). Usually one. */
  adminPlayers?: readonly string[];
  /** The night is a Test Night (practice-only options). */
  isTest?: boolean;
  /** Team games (Wavelength): the teams made in setup (names + members), already validated by the runner. */
  teams?: { name: string; members: string[] }[];
}

/** What the engine needs to know about the current phase. */
export interface PhaseInfo {
  /** Unique per phase instance, e.g. "r3:playing". A new id = a new phase (timer restarts, +30s resets). */
  id: string;
  /** Players expected to submit in this phase (empty = not a submit phase). */
  submitters: readonly string[];
  /** Timer for this phase: ms, 'noLimit', or null (no timer, e.g. picking from options). */
  timer: TimerSetting;
  /** +30s is offered in this phase (design.md Topic 6 table). */
  addTimeAllowed: boolean;
  /** Submissions are anonymous → shuffled as soon as everyone has submitted. */
  anonymous: boolean;
  /** Who may tap Next/Begin: a player id, 'anyone', or null (no Next in this phase). */
  nextBy: string | 'anyone' | null;
  /** Key role holder this phase (judge, reader, Guesser…), for the disconnect popup. */
  roleHolder: string | null;
  /**
   * Next/Begin runs a 3…2…1 before the next phase. Default false: manual Next transitions are immediate
   * (owner correction 2026-12-09) — set it only where an approved game rule requires a countdown.
   */
  nextCountdown?: boolean;
}

export interface SubmissionEntry {
  playerId: string;
  payload: unknown;
}

export interface PhaseEndInput {
  reason: 'allSubmitted' | 'timer';
  /** Submitted entries. Shuffled (never in arrival order) when the phase is anonymous. */
  entries: SubmissionEntry[];
  /** Submitters with nothing submitted and no draft → the game's timeout rule applies. */
  missing: string[];
}

export type ActionResult<S> = { ok: true; state: S; awards?: Record<string, number> } | { ok: false; code: RejectionCode };

export type WinnerCheck = { kind: 'none' } | { kind: 'winners'; winners: string[] };

export interface GameModule<S = unknown> {
  key: GameKey;
  settingsSpec: SettingsSpec;
  /**
   * Live timer editing (owner 2026-12-14): 'seconds' setting key → the state field holding that timer
   * (number ms | 'noLimit'). Only these timers can be changed mid-game; a change applies from the next phase.
   */
  timerFields?: Readonly<Record<string, string>>;
  /** Minimum participants (owner 2026-12-13) — enforced by the runner at Start and shown in setup. */
  minPlayers?: number;
  /** Adaptive setup defaults for this many participants (applied to settings the owner has not changed). */
  adaptiveDefaults?(players: number): Record<string, SettingValue>;
  setup(ctx: SetupContext): S;
  phase(state: S): PhaseInfo;
  /**
   * Validates a submission payload (shape/allowed values) before the engine stores it. `ctx` carries the
   * content snapshot (CAH validates the complete black + white display before accepting it).
   */
  validateSubmission(state: S, playerId: string, payload: unknown, ctx?: GameContext): RejectionCode | null;
  /** Phase ended: everyone submitted (after 3…2…1) or the timer ran out. */
  onPhaseEnd(state: S, input: PhaseEndInput, ctx: GameContext): ActionResult<S>;
  /** Role holder tapped Next/Begin (after 3…2…1). */
  onNext(state: S, ctx: GameContext): ActionResult<S>;
  /** Game-specific actions (`gameAction`). */
  handleAction(state: S, playerId: string, action: unknown, ctx: GameContext): ActionResult<S>;
  /** A player left / was skipped: pass key roles on. */
  onPlayerLeft(state: S, playerId: string, mode: Exclude<DisconnectChoice, 'wait'> | 'left', ctx: GameContext): S;
  /** ⚙️ Skip round: throw the round away, same role holder, fresh card. */
  skipRound(state: S, ctx: GameContext): S;
  /** Score keys (players, or teams in team games) and who belongs to each. */
  scoreKeys(state: S): string[];
  membersOf(state: S, scoreKey: string): string[];
  /** Winner check after any score change (incl. ⚙️ score edits). Ties → game handles its tiebreaker. */
  checkWinner(state: S, scores: Readonly<Record<string, number>>): WinnerCheck;
  /** Views — public projector view, and each player's own view. Never include others' secrets. */
  projectorView(state: S, scores: Readonly<Record<string, number>>): unknown;
  playerView(state: S, playerId: string): unknown;
  /** Admin player's extras (e.g. Herd merge check). */
  adminExtras?(state: S, playerId: string): unknown;
  /**
   * Shared content selection (approved 2026-12-08, decision 4): true when NO valid round can proceed
   * with the eligible content (the deck returned `exhausted` and the game cannot offer fewer
   * choices). The engine then pauses for the authenticated laptop host's decision (⚙️ Skip round
   * = try a fresh card, or End game). Games without content omit it.
   */
  contentExhausted?(state: S): boolean;
  /** The game's content deck state (persisted to the repetition/Seen/Asked history after every save). */
  deck?(state: S): DeckState | null;
  /**
   * Setup eligibility checked before Start (e.g. Wavelength: ≥1 warm-up + enough spectrums for the
   * option count). Returns a generic code — never a restriction reason.
   */
  checkSetup?(ctx: SetupContext): RejectionCode | null;
  /** Team games (Wavelength): the winning team's name for the night history. */
  teamName?(state: S, winners: readonly string[]): string | null;
  /**
   * After a server restart (the saved game comes back paused): adjust state that referred to data held
   * only in memory (What Do You Meme temporary judge uploads — approved crash exception 2026-12-06).
   */
  recovered?(state: S): S;
  /**
   * Temporary in-memory photo references the state still uses (What Do You Meme judge uploads). The
   * server deletes every other upload of the game — nothing is kept longer than its round.
   */
  tempPhotos?(state: S): string[];
}
