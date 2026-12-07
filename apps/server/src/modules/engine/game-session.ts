import type { Clock } from './clock';
import type { GameModule } from './contract';
import { dispatch, nextDeadline, restoreAfterCrash, type Actor, type DispatchResult, type EngineCommand, type LiveGame } from './engine';
import type { LiveStateStore } from './live-state-store';
import type { Rng } from './random';

/**
 * Runs one live game: applies commands through the engine and saves state after EVERY accepted
 * action (crash resume). Networking lives elsewhere (realtime module); this class is transport-free.
 */
export class GameSession<S> {
  private constructor(
    private readonly module: GameModule<S>,
    private live: LiveGame<S>,
    private readonly store: LiveStateStore,
    private readonly clock: Clock,
    private readonly rng: Rng,
  ) {}

  static async start<S>(module: GameModule<S>, live: LiveGame<S>, deps: { store: LiveStateStore; clock: Clock; rng: Rng }): Promise<GameSession<S>> {
    await deps.store.save(live);
    return new GameSession(module, live, deps.store, deps.clock, deps.rng);
  }

  /** Crash/restart: reload the saved game; it comes back paused with the remaining time kept. */
  static async resume<S>(module: GameModule<S>, deps: { store: LiveStateStore; clock: Clock; rng: Rng }): Promise<GameSession<S> | null> {
    const saved = (await deps.store.load()) as LiveGame<S> | null;
    if (!saved) return null;
    const live = restoreAfterCrash(saved);
    if (live.version !== saved.version) await deps.store.save(live); // finished games are restored unchanged
    return new GameSession(module, live, deps.store, deps.clock, deps.rng);
  }

  get current(): LiveGame<S> {
    return this.live;
  }

  async handle(actor: Actor, command: EngineCommand): Promise<DispatchResult<S>> {
    const result = dispatch(this.module, this.live, actor, command, { now: this.clock.now(), rng: this.rng });
    if (result.ok) {
      this.live = result.live;
      await this.store.save(this.live);
    }
    return result;
  }

  /** Called by a scheduler at `nextDeadline()`. */
  async tick(): Promise<DispatchResult<S> | null> {
    const due = nextDeadline(this.live);
    if (due === null || this.clock.now() < due) return null;
    return this.handle({ kind: 'system' }, { type: 'tick' });
  }

  nextDeadline(): number | null {
    return nextDeadline(this.live);
  }
}
