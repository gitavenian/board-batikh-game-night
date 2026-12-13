import { GAME_KEYS } from '@board-batikh/shared';
import mongoose, { type Connection, type Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { FakeClock, seededRng } from '../src/modules/engine';
import { GameRunner, GameplayError, type RunnerTimers } from '../src/modules/gameplay/game-runner';
import { PresenceService } from '../src/modules/gameplay/presence.service';
import { fishyGame } from '../src/modules/games/fishy/fishy';
import { huesGame, type HuesState } from '../src/modules/games/hues/hues';
import { herdGame } from '../src/modules/games/herd/herd';
import { NightService } from '../src/modules/night/night.service';
import { TrackingService } from '../src/modules/night/tracking.service';
import { ContentHistoryService } from '../src/modules/selection/content-history.service';
import { ContentSnapshotService } from '../src/modules/selection/content-snapshot.service';
import { RestrictionService } from '../src/modules/selection/restriction.service';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** Adaptive defaults + minimum players at Start, through the real runner (owner 2026-12-13). Synthetic data only. */
const mongoUp = inject('mongoAvailable');
describe.skipIf(!mongoUp)('runner: adaptive defaults from the REAL starting players; minimums enforced', () => {
  let conn: Connection;
  let M: Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  let night: NightService;
  let presence: PresenceService;
  let nightId: string;
  const P: string[] = [];
  const timers: RunnerTimers = { set: () => 1, clear: () => undefined };
  let runner: GameRunner;
  const fail = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (e) {
      return e instanceof GameplayError ? e.code : (e as Error).message;
    }
  };
  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    expect(conn.db!.databaseName).toMatch(/^board_batikh_test_/);
    M = conn.models as typeof M;
    await Promise.all(Object.values(M).map((m) => m.init()));
    for (const key of GAME_KEYS) await M.Game!.create({ key, displayName: `Synthetic ${key}`, sticker: new mongoose.Types.ObjectId() });
    for (const i of [1, 2, 3, 4]) P.push(String((await M.Player!.create({ names: { en: `Synthetic ${i}` }, color: '#202020', pronoun: 'he' }))._id));
    night = new NightService(M.Night!, M.DeviceSession!, M.LiveState!, M.Player!, M.Game!);
    await night.recoverOnStartup();
    nightId = String((await night.openNight({ isTest: false }))._id);
    for (const p of P) await night.join(nightId, p, { hostApproved: true });
    presence = new PresenceService();
    const tracking = new TrackingService(M.Seen!, M.Asked!);
    const history = new ContentHistoryService(M.Playthrough!, M.CardShown!, M.CardNameHistory!, tracking, M.Night! as never, M.Player! as never);
    const restrictions = new RestrictionService(M.Restriction!, M.Player!, M.Card!);
    const snapshots = new ContentSnapshotService(M.Pack!, M.Card!, M.Player!, M.Seen!, M.Asked!, M.Settings!, history, restrictions);
    runner = new GameRunner({ liveStates: M.LiveState!, nights: M.Night!, night, snapshots, history, presence, modules: [fishyGame, huesGame, herdGame] as never, clock: new FakeClock(9_000_000), rng: seededRng(3), timers });
  });
  afterAll(async () => {
    runner?.dispose();
    if (conn) await dropAndClose(conn);
  });

  it('below the minimum → refused on the server (Sounds Fishy needs 4; Hues and Herd need 3)', async () => {
    for (const p of P.slice(0, 2)) presence.connected(p);
    expect(await fail(runner.start({ night: nightId, game: 'hues', startNow: true }))).toBe('notAllowed');
    expect(await fail(runner.start({ night: nightId, game: 'herd', startNow: true }))).toBe('notAllowed');
    presence.connected(P[2]!);
    expect(await fail(runner.start({ night: nightId, game: 'fishy', startNow: true }))).toBe('notAllowed'); // 3 < 4
  });

  it('defaults from the 3 players who start (Hues: 2 rotations); a deliberate choice is kept', async () => {
    const live = await runner.start({ night: nightId, game: 'hues', startNow: true });
    expect((live.state as HuesState).rotations).toBe(2);
    expect((live.state as HuesState).players).toHaveLength(3);
    await runner.abandon();
    await M.LiveState!.deleteMany({}); // throwaway DB: a fresh start in the same night
    const kept = await runner.start({ night: nightId, game: 'hues', startNow: true, settings: { rotations: 1 }, touched: ['rotations'] });
    expect((kept.state as HuesState).rotations).toBe(1);
    await runner.abandon();
  });
});
