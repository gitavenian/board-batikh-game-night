import type { GameKey, PublicPlayer, RejectionCode } from '@board-batikh/shared';
import { Types, type Model } from 'mongoose';
import type { Clock } from '../engine/clock';
import type { GameModule } from '../engine/contract';
import { createLiveGame, type Actor, type DispatchResult, type EngineCommand, type EngineSettings, type LiveGame } from '../engine/engine';
import { GameSession } from '../engine/game-session';
import { MongoLiveStateStore, type LiveStateStore } from '../engine/live-state-store';
import type { Rng } from '../engine/random';
import { usesRotatingStarter } from '../engine/rotation';
import { checkSetting, defaultSettings, testOnlySettingsOn, type SettingsValues } from '../engine/settings';
import { buildViews, type GameViews } from '../engine/views';
import type { NightService } from '../night/night.service';
import type { LiveStateDoc } from '../night/schemas/live-state.schema';
import type { ContentHistoryService } from '../selection/content-history.service';
import type { ContentSnapshotService } from '../selection/content-snapshot.service';
import type { PackSelection } from '../selection/eligibility';
import type { ContentSnapshot } from '../selection/types';
import { lobbyStatus, playersForStart, type LobbyStatus } from './lobby';
import { reconcileTeams } from '../games/wavelength/wavelength';
import type { PresenceChange, PresenceService } from './presence.service';

/**
 * Runs the night's ONE live game on the server (design.md Topics 1, 2, 5, 6): Start / Start now,
 * rotating starter, content snapshot + deck history, engine commands through a single serialized
 * queue (no two commands interleave — concurrent taps, timer ticks and connection events are applied
 * one at a time), save after every accepted action, timers, presence → disconnect/reconnect,
 * idempotent game completion and crash recovery. Transport-free: the realtime layer calls it and
 * publishes the views it builds.
 */

export type GameplayErrorCode = RejectionCode | 'gameInProgress' | 'unknownGame' | 'invalidSettings' | 'nightNotOpen' | 'contentUnavailable';

export class GameplayError extends Error {
  constructor(
    readonly code: GameplayErrorCode,
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
    this.name = 'GameplayError';
  }
}

export interface RunnerTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const realTimers: RunnerTimers = {
  set: (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
  clear: (h) => clearTimeout(h as NodeJS.Timeout),
};

export interface GameRunnerDeps {
  liveStates: Model<LiveStateDoc>;
  nights: Model<unknown>;
  night: NightService;
  snapshots: ContentSnapshotService;
  history: ContentHistoryService;
  presence: PresenceService;
  modules: readonly GameModule<unknown>[];
  clock: Clock;
  rng: Rng;
  timers: RunnerTimers;
  /** Tests may inject a store; production uses the MongoDB LiveState document of the night. */
  storeFor?: (nightId: string) => LiveStateStore;
}

export interface StartInput {
  night: string;
  game: GameKey;
  settings?: Record<string, unknown>;
  engine?: Partial<EngineSettings>;
  /** Content games: the setup's pack choice (validated by the snapshot builder). */
  packs?: PackSelection[];
  /** "Start now": start with the connected players; the missing ones wait for the next game. */
  startNow?: boolean;
  /** Designated admin player(s) among tonight's members (Herd merge check). */
  adminPlayers?: string[];
  /** Settings the setup owner changed on purpose — adaptive defaults never overwrite them. */
  touched?: string[];
  /** Team games (Wavelength): the setup's teams (re-checked here against the real starting players). */
  teams?: { name: string; members: string[] }[];
}

type Listener = () => void;

export class GameRunner {
  private session: GameSession<unknown> | null = null;
  private module: GameModule<unknown> | null = null;
  private nightId: string | null = null;
  private store: LiveStateStore | null = null;
  private storedNames: Record<string, string[]> = {};
  private finalized = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private timer: unknown = null;
  private readonly listeners = new Set<Listener>();
  private readonly modules: Map<string, GameModule<unknown>>;
  private readonly stopPresence: () => void;

  constructor(private readonly deps: GameRunnerDeps) {
    this.modules = new Map(deps.modules.map((m) => [m.key, m]));
    this.stopPresence = deps.presence.onChange((change) => void this.onPresence(change).catch(() => undefined));
  }

  /** Stops timers and listeners (shutdown / tests). */
  dispose(): void {
    if (this.timer !== null) this.deps.timers.clear(this.timer);
    this.timer = null;
    this.stopPresence();
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get live(): LiveGame<unknown> | null {
    return this.session?.current ?? null;
  }

  /** Commands are applied strictly one after another. */
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private storeFor(nightId: string): LiveStateStore {
    return this.deps.storeFor?.(nightId) ?? new MongoLiveStateStore(this.deps.liveStates, this.deps.nights, new Types.ObjectId(nightId));
  }

  // ------------------------------------------------------------------ lobby + start

  async lobby(nightId: string): Promise<LobbyStatus> {
    const night = await this.openNight(nightId);
    return lobbyStatus(this.members(night), this.deps.presence.online());
  }

  private members(night: { players: unknown[]; departed?: unknown[] }): string[] {
    const departed = new Set((night.departed ?? []).map(String));
    return night.players.map(String).filter((p) => !departed.has(p));
  }

  private async openNight(nightId: string) {
    const night = await this.deps.night.unfinishedNight();
    if (!night || String(night._id) !== nightId || night.ending) throw new GameplayError('nightNotOpen', 'The night is not open');
    return night;
  }

  private validSettings(module: GameModule<unknown>, overrides: Record<string, unknown> = {}): SettingsValues {
    const settings = defaultSettings(module.settingsSpec);
    const issues: string[] = [];
    for (const [key, value] of Object.entries(overrides)) {
      const check = checkSetting(module.settingsSpec, key, value);
      if (check.ok) settings[key] = check.value;
      else issues.push(check.message);
    }
    if (issues.length) throw new GameplayError('invalidSettings', 'Invalid settings', issues);
    return settings;
  }

  start(input: StartInput): Promise<LiveGame<unknown>> {
    return this.serialize(async () => {
      if (this.session) throw new GameplayError('gameInProgress', 'A game is already running (or its winner screen is still open)');
      const night = await this.openNight(input.night);
      const module = this.modules.get(input.game);
      if (!module) throw new GameplayError('unknownGame', `No game module for "${input.game}"`);
      const settings0 = this.validSettings(module, input.settings);
      // Test-night-only options (e.g. Sounds Fishy practice) are refused in a Real Night — whatever the client sends
      if (!night.isTest && testOnlySettingsOn(module.settingsSpec, settings0).length) throw new GameplayError('notAllowed', 'This option is only available in a Test Night');
      const chosen = playersForStart(lobbyStatus(this.members(night), this.deps.presence.online()), !!input.startNow);
      if (!chosen.ok) throw new GameplayError(chosen.code, chosen.code === 'waitingForPlayers' ? 'Waiting for every lobby player to connect' : 'Nobody is connected');
      const players = chosen.players;
      if (module.minPlayers && players.length < module.minPlayers) throw new GameplayError('notAllowed', `This game needs at least ${module.minPlayers} players`);
      // adaptive defaults from the REAL starting players (owner 2026-12-13); deliberate choices are kept
      const settings = { ...settings0 };
      for (const [k, v] of Object.entries(module.adaptiveDefaults?.(players.length) ?? {})) if (!(input.touched ?? []).includes(k) && k in module.settingsSpec) settings[k] = v;
      const playthrough = String(new Types.ObjectId());

      let content: ContentSnapshot | undefined;
      if (input.packs) {
        const built = await this.deps.snapshots.build({ game: input.game, night: input.night, playthrough, players, packs: input.packs });
        if (!built.ok) throw new GameplayError('invalidSettings', 'The pack selection is not valid', built.issues);
        content = built.snapshot;
      }
      const now = this.deps.clock.now();
      const joinOrder = night.players.map(String);
      // team games: departed players drop out, newcomers join the smaller team — then validated by checkSetup
      const teams = input.teams ? reconcileTeams(input.teams, players, this.deps.rng) : undefined;
      const setupCode = module.checkSetup?.({ now, rng: this.deps.rng, settings, players, joinOrder, starter: null, isTest: !!night.isTest, ...(teams ? { teams } : {}), ...(input.adminPlayers ? { adminPlayers: input.adminPlayers } : {}), ...(content ? { content } : {}) });
      if (setupCode) throw new GameplayError(setupCode, 'Not enough eligible content for these settings');

      // Only now (everything valid) advance the rotation and record the playthrough.
      const starter = usesRotatingStarter(input.game) ? await this.deps.night.pickStarter(input.night, input.game, players) : null;
      await this.deps.history.startPlaythrough({ id: playthrough, game: input.game, night: input.night, players });
      const live = createLiveGame(
        module,
        { players, joinOrder, starter, settings, isTest: !!night.isTest, ...(teams ? { teams } : {}), ...(input.adminPlayers ? { adminPlayers: input.adminPlayers } : {}), ...(input.engine ? { engine: input.engine } : {}), meta: { night: input.night, playthrough, ...(input.packs ? { packs: input.packs } : {}) } },
        { now, rng: this.deps.rng, ...(content ? { content } : {}) },
      );
      const store = this.storeFor(input.night);
      this.session = await GameSession.start(module, live, { store, clock: this.deps.clock, rng: this.deps.rng, ...(content ? { content } : {}) });
      this.module = module;
      this.nightId = input.night;
      this.store = store;
      this.storedNames = content?.nameHistory ?? {};
      await this.persistDeck();
      if (live.finished) await this.finalize();
      this.schedule();
      this.notify();
      return this.session.current;
    });
  }

  // ------------------------------------------------------------------ commands

  handle(actor: Actor, command: EngineCommand): Promise<DispatchResult<unknown>> {
    return this.serialize(async () => {
      if (!this.session) return { ok: false, code: 'noActiveGame', live: null as never };
      const result = await this.session.handle(actor, command);
      if (result.ok) await this.afterAccepted(command, result);
      return result;
    });
  }

  private async afterAccepted(command: EngineCommand, result: Extract<DispatchResult<unknown>, { ok: true }>): Promise<void> {
    await this.persistDeck();
    for (const effect of result.effects) {
      if (effect.type === 'removeFromNight') {
        await this.deps.night.leave(this.nightId!, effect.playerId, { kickedTonight: command.type === 'kick' });
      } else if (effect.type === 'gameFinished') {
        await this.finalize();
      }
    }
    this.schedule();
    this.notify();
  }

  /** Writes the deck's repetition / name / Seen / Asked history (idempotent — safe to repeat). */
  private async persistDeck(): Promise<void> {
    const live = this.session?.current;
    const deck = live && this.module?.deck?.(live.state);
    if (!live?.meta || !deck) return;
    await this.deps.history.persistDeck({ playthrough: live.meta.playthrough, game: live.gameKey as GameKey, deck, storedNameHistory: this.storedNames });
  }

  /** Records the result once (resultId = playthrough) and closes the playthrough. Idempotent. */
  private async finalize(): Promise<void> {
    const live = this.session?.current;
    if (!live?.finished || !live.meta || this.finalized.has(live.meta.playthrough)) return;
    const { winners, cancelled } = live.finished;
    const teamName = !cancelled && this.module?.teamName ? this.module.teamName(live.state, winners) : null;
    await this.deps.night.recordGame(live.meta.night, { resultId: live.meta.playthrough, gameKey: live.gameKey as GameKey, winners, cancelled, ...(teamName ? { teamName } : {}) });
    await this.deps.history.endPlaythrough(live.meta.playthrough);
    await this.persistDeck();
    this.finalized.add(live.meta.playthrough);
  }

  /** Winner screen → any phone taps Back to menu (design.md Topic 5). */
  backToMenu(actor: Actor): Promise<void> {
    return this.serialize(async () => {
      const live = this.session?.current;
      if (!live) throw new GameplayError('noActiveGame', 'No game');
      if (!live.finished) throw new GameplayError('wrongPhase', 'The game is still running');
      if (actor.kind === 'player' && !this.members(await this.openNight(this.nightId!)).includes(actor.playerId)) throw new GameplayError('notAllowed', 'Not in tonight');
      if (actor.kind === 'system') throw new GameplayError('notAllowed', 'Not a device');
      await this.finalize();
      await this.store!.clear();
      this.clearTimer();
      this.session = null;
      this.module = null;
      this.notify();
    });
  }

  /** True when the player takes part in the running (not finished) game. */
  isPlaying(playerId: string): boolean {
    const live = this.session?.current;
    return !!live && !live.finished && live.players.includes(playerId) && !live.excluded.includes(playerId);
  }

  /**
   * End night removed the night (and its LiveState) — forget the in-memory game without writing
   * anything. An unfinished game is simply not recorded (it never completed).
   */
  abandon(): Promise<void> {
    return this.serialize(async () => {
      this.clearTimer();
      this.session = null;
      this.module = null;
      this.store = null;
      this.notify();
    });
  }

  // ------------------------------------------------------------------ presence

  private async onPresence(change: PresenceChange): Promise<void> {
    const live = this.session?.current;
    if (!live || live.finished || !live.players.includes(change.playerId)) return;
    await this.handle({ kind: 'system' }, change.online ? { type: 'reconnected', playerId: change.playerId } : { type: 'disconnected', playerId: change.playerId });
  }

  // ------------------------------------------------------------------ timers

  private clearTimer(): void {
    if (this.timer !== null) this.deps.timers.clear(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.clearTimer();
    const due = this.session?.nextDeadline();
    if (due === null || due === undefined) return;
    this.timer = this.deps.timers.set(() => void this.runDue().catch(() => undefined), Math.max(0, due - this.deps.clock.now()));
  }

  /** Applies a due timer / countdown end (also called by the scheduled timer). */
  runDue(): Promise<boolean> {
    return this.serialize(async () => {
      if (!this.session) return false;
      const result = await this.session.tick();
      if (result?.ok) {
        await this.afterAccepted({ type: 'tick' }, result);
        return true;
      }
      this.schedule();
      return false;
    });
  }

  // ------------------------------------------------------------------ crash recovery

  /**
   * After a restart: the open night's saved game comes back PAUSED at the same moment, with the same
   * cards and names (deck state is part of the saved game); the content snapshot is rebuilt from the
   * database with the saved deck's cards pinned. A finished game's result is (re)recorded idempotently.
   */
  resumeAfterRestart(): Promise<LiveGame<unknown> | null> {
    return this.serialize(async () => {
      const night = await this.deps.night.unfinishedNight();
      if (!night || night.ending) return null;
      const nightId = String(night._id);
      const store = this.storeFor(nightId);
      const saved = await store.load();
      if (!saved) return null;
      const module = this.modules.get(saved.gameKey);
      if (!module) throw new GameplayError('unknownGame', `No game module for "${saved.gameKey}"`);
      let content: ContentSnapshot | undefined;
      if (saved.meta?.packs) {
        const deck = module.deck?.(saved.state);
        const pinnedCards = deck ? [...new Set(Object.values(deck.draws).map((d) => d.card))] : [];
        const built = await this.deps.snapshots.build({ game: saved.gameKey as GameKey, night: nightId, playthrough: saved.meta.playthrough, players: saved.players, packs: saved.meta.packs as PackSelection[], pinnedCards });
        if (!built.ok) throw new GameplayError('contentUnavailable', 'The saved game\'s packs are no longer valid', built.issues);
        content = built.snapshot;
      }
      this.session = await GameSession.resume(module, { store, clock: this.deps.clock, rng: this.deps.rng, saved, ...(content ? { content } : {}) });
      this.module = module;
      this.nightId = nightId;
      this.store = store;
      // The stored name history already contains what this playthrough wrote before the crash.
      this.storedNames = content?.nameHistory ?? {};
      await this.persistDeck();
      await this.finalize();
      this.schedule();
      this.notify();
      return this.session!.current;
    });
  }

  /**
   * P2-5 (2026-12-13): after `resumeAfterRestart` FAILED, the saved game can't come back. Forget any
   * half-restored game in memory and remove the unfinished night's saved game, so it can't block a new
   * game (a new game's first save would be refused as older than the stored one) or Cancel tonight.
   * The night itself, its earlier results and every history record stay untouched. Returns true when
   * nothing is left behind; false when the saved game could not be removed (then End night still
   * clears it).
   */
  discardUnrecoverableSave(): Promise<boolean> {
    return this.serialize(async () => {
      this.clearTimer();
      this.session = null;
      this.module = null;
      this.store = null;
      try {
        const night = await this.deps.night.unfinishedNight();
        if (night && !night.ending) await this.storeFor(String(night._id)).clear();
        return true;
      } catch {
        return false;
      } finally {
        this.notify();
      }
    });
  }

  // ------------------------------------------------------------------ views

  /** Role-specific views for every device (projector + each player's own). */
  views(players: PublicPlayer[], adminPlayerIds: readonly string[] = []): GameViews | null {
    if (!this.session || !this.module) return null;
    return buildViews(this.module, this.session.current, { now: this.deps.clock.now(), players, adminPlayerIds });
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }
}
