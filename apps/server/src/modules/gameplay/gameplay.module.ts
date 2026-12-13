import { Module, type OnModuleDestroy, Inject, Injectable } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { systemClock } from '../engine/clock';
import { cryptoRng } from '../engine/random';
import { NightModule } from '../night/night.module';
import { NightService } from '../night/night.service';
import { LIVE_STATE_MODEL, type LiveStateDoc } from '../night/schemas/live-state.schema';
import { NIGHT_MODEL } from '../night/schemas/night.schema';
import { ContentHistoryService } from '../selection/content-history.service';
import { ContentSnapshotService } from '../selection/content-snapshot.service';
import { SelectionModule } from '../selection/selection.module';
import { GameRunner, realTimers } from './game-runner';
import { AppConfigService } from '../../config/app-config.service';
import { PresenceService } from './presence.service';
import { syntheticTestGame } from './synthetic-test-game';
import { herdGame } from '../games/herd/herd';
import { cahGame } from '../games/cah/cah';
import { memeGame } from '../games/meme/meme';
import { fishyGame } from '../games/fishy/fishy';
import { eayGame } from '../games/eay/eay';
import { quiplashGame } from '../games/quiplash/quiplash';
import { huesGame } from '../games/hues/hues';
import { wavelengthGame } from '../games/wavelength/wavelength';
import type { GameModule } from '../engine/contract';

/**
 * Registered game modules (in build order): Herd Mentality, Cards Against Humanity, What Do You Meme, Sounds Fishy, Enough About You. With
 * BB_SYNTHETIC_GAMES=1 (synthetic data only — enforced by the env schema) the synthetic shared-controls
 * test game is added under the slot of a game that isn't built yet. Two modules can never share a key.
 */
export const GAME_MODULES = Symbol('GAME_MODULES');

export function registeredModules(synthetic: boolean): GameModule<unknown>[] {
  // the synthetic shared-controls test game borrows the hues slot only with BB_SYNTHETIC_GAMES=1 (Hues and Cues otherwise)
  const modules = [herdGame, cahGame, memeGame, fishyGame, eayGame, quiplashGame, synthetic ? syntheticTestGame : huesGame, wavelengthGame] as GameModule<unknown>[];
  const keys = modules.map((m) => m.key);
  const dup = keys.find((k, i) => keys.indexOf(k) !== i);
  if (dup) throw new Error(`Two game modules use the key "${dup}"`);
  return modules;
}

@Injectable()
class GameRunnerShutdown implements OnModuleDestroy {
  constructor(@Inject(GameRunner) private readonly runner: GameRunner) {}
  onModuleDestroy(): void {
    this.runner.dispose();
  }
}

/**
 * Shared gameplay infrastructure: lobby readiness, presence and the game runner. No controllers or
 * socket handlers yet (engine ↔ realtime wiring comes with the first game / frontend milestone).
 */
@Module({
  imports: [NightModule, SelectionModule],
  providers: [
    PresenceService,
    { provide: GAME_MODULES, inject: [AppConfigService], useFactory: (config: AppConfigService) => registeredModules(config.get('BB_SYNTHETIC_GAMES') === '1') },
    {
      provide: GameRunner,
      inject: [getModelToken(LIVE_STATE_MODEL), getModelToken(NIGHT_MODEL), NightService, ContentSnapshotService, ContentHistoryService, PresenceService, GAME_MODULES],
      useFactory: (liveStates: Model<LiveStateDoc>, nights: Model<unknown>, night: NightService, snapshots: ContentSnapshotService, history: ContentHistoryService, presence: PresenceService, modules: []) =>
        new GameRunner({ liveStates, nights, night, snapshots, history, presence, modules, clock: systemClock, rng: cryptoRng, timers: realTimers }),
    },
    GameRunnerShutdown,
  ],
  exports: [PresenceService, GameRunner, GAME_MODULES],
})
export class GameplayModule {}
