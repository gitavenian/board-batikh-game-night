import { GAME_KEYS } from '@board-batikh/shared';
import mongoose, { type Connection, type Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { FakeClock, seededRng, type LiveGame } from '../src/modules/engine';
import { GameRunner, GameplayError, type RunnerTimers } from '../src/modules/gameplay/game-runner';
import { PresenceService } from '../src/modules/gameplay/presence.service';
import { NightService } from '../src/modules/night/night.service';
import { TrackingService } from '../src/modules/night/tracking.service';
import { ContentHistoryService } from '../src/modules/selection/content-history.service';
import { ContentSnapshotService } from '../src/modules/selection/content-snapshot.service';
import { RestrictionService } from '../src/modules/selection/restriction.service';
import { contentGame, type ContentGameState } from './engine/content-game';
import { sampleGame } from './engine/sample-game';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** Shared gameplay runner — SYNTHETIC games and data on an isolated board_batikh_test_* database. */
const mongoUp = inject('mongoAvailable');

describe.skipIf(!mongoUp)('game runner: lobby, commands, persistence, recovery (throwaway DB)', () => {
  let conn: Connection;
  let M: Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  let night: NightService;
  let presence: PresenceService;
  let clock: FakeClock;
  let nightId: string;
  let fishyPack: string;
  const P: string[] = [];
  const scheduled: { fn: () => void; ms: number }[] = [];
  const timers: RunnerTimers = { set: (fn, ms) => (scheduled.push({ fn, ms }), scheduled.length), clear: () => undefined };
  const runners: GameRunner[] = [];

  /** A fresh runner instance = a fresh server process sharing the same database. */
  function makeRunner(modules = [sampleGame, contentGame]) {
    const tracking = new TrackingService(M.Seen!, M.Asked!);
    const history = new ContentHistoryService(M.Playthrough!, M.CardShown!, M.CardNameHistory!, tracking, M.Night! as never, M.Player! as never);
    const restrictions = new RestrictionService(M.Restriction!, M.Player!, M.Card!);
    const snapshots = new ContentSnapshotService(M.Pack!, M.Card!, M.Player!, M.Seen!, M.Asked!, M.Settings!, history, restrictions);
    const runner = new GameRunner({ liveStates: M.LiveState!, nights: M.Night!, night, snapshots, history, presence, modules: modules as never, clock, rng: seededRng(9), timers });
    runners.push(runner);
    return runner;
  }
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
    fishyPack = String((await M.Pack!.create({ game: 'fishy', language: 'en', style: 'S', name: 'Sounds Fishy - English - Synthetic' }))._id);
    for (const i of [1, 2, 3, 4, 5, 6]) await M.Card!.create({ cardId: `SY-Q00${i}`, pack: fishyPack, game: 'fishy', cardType: 'question', text: `Synthetic question ${i}?`, answer: `SECRET-ANSWER-${i}` });
    night = new NightService(M.Night!, M.DeviceSession!, M.LiveState!, M.Player!, M.Game!);
    await night.recoverOnStartup();
    nightId = String((await night.openNight({ isTest: false }))._id);
    for (const p of P) await night.join(nightId, p, { hostApproved: true });
    presence = new PresenceService();
    clock = new FakeClock(5_000_000);
  });
  afterAll(async () => {
    for (const r of runners) r.dispose();
    if (conn) await dropAndClose(conn);
  });

  it('lobby readiness: Start waits for everyone; Start now uses those present; nothing changes on a refused start', async () => {
    const runner = makeRunner();
    for (const p of P.slice(0, 3)) presence.connected(p);
    const lobby = await runner.lobby(nightId);
    expect(lobby).toMatchObject({ ready: false, present: P.slice(0, 3), missing: [P[3]] });
    expect(await fail(runner.start({ night: nightId, game: 'cah' }))).toBe('waitingForPlayers');
    expect(await fail(runner.start({ night: nightId, game: 'herd', startNow: true }))).toBe('unknownGame');
    expect(await fail(runner.start({ night: nightId, game: 'cah', startNow: true, settings: { writeSeconds: 1 } }))).toBe('invalidSettings');
    expect(await fail(runner.start({ night: nightId, game: 'fishy', startNow: true, packs: [{ pack: fishyPack, tones: ['dark'] }] }))).toBe('invalidSettings');
    const tooFew = makeRunner([{ ...contentGame, checkSetup: (ctx) => (ctx.content!.cards.length >= 99 ? null : 'contentExhausted') }]);
    expect(await fail(tooFew.start({ night: nightId, game: 'fishy', startNow: true, packs: [{ pack: fishyPack }] }))).toBe('contentExhausted');
    // a Test-Night-only option (e.g. Sounds Fishy practice) is refused in this REAL night, before anything is recorded
    const practiceGame = makeRunner([{ ...contentGame, settingsSpec: { ...contentGame.settingsSpec, practice: { kind: 'bool', default: false, testNightOnly: true } } } as never]);
    expect(await fail(practiceGame.start({ night: nightId, game: 'fishy', startNow: true, settings: { practice: true }, packs: [{ pack: fishyPack }] }))).toBe('notAllowed');
    const n = await M.Night!.findById(nightId).lean<{ rotationIndex?: number }>();
    expect(n!.rotationIndex ?? 0).toBe(0); // refused starts never advance the rotation
    expect(await M.Playthrough!.countDocuments()).toBe(0);
    expect(await M.LiveState!.countDocuments()).toBe(0);

    const live = await runner.start({ night: nightId, game: 'cah', startNow: true, settings: { writeSeconds: 30 } });
    expect(live.players).toEqual(P.slice(0, 3)); // the missing player waits for the next game
    expect(live.starter).toBe(P[0]); // rotating starter
    expect((await M.Night!.findById(nightId).lean<{ rotationIndex: number }>())!.rotationIndex).toBe(1);
    expect(await fail(runner.start({ night: nightId, game: 'cah', startNow: true }))).toBe('gameInProgress');
    expect((await M.LiveState!.findOne().lean<{ version: number }>())!.version).toBe(live.version);
    // finish and leave the winner screen
    await runner.handle({ kind: 'host' }, { type: 'endGame', mode: 'cancel' });
    await runner.backToMenu({ kind: 'player', playerId: P[1]! });
    expect(await M.LiveState!.countDocuments()).toBe(0);
    expect((await M.Night!.findById(nightId).lean<{ gamesPlayed: { cancelled: boolean }[] }>())!.gamesPlayed).toMatchObject([{ cancelled: true }]);
  });

  it('concurrent taps, duplicates, stale commands and timer races are applied one at a time', async () => {
    presence.connected(P[3]!);
    const runner = makeRunner();
    let live = (await runner.start({ night: nightId, game: 'cah' })) as LiveGame<{ stage: string }>; // all 4 connected now
    expect(live.starter).toBe(P[1]); // rotation moved on
    await runner.handle({ kind: 'player', playerId: P[1]! }, { type: 'next' }); // immediate (owner 2026-12-09)
    live = runner.live as LiveGame<{ stage: string }>;
    expect(live.state.stage).toBe('write');
    const phase = live.phaseId;
    const writers = P.filter((p) => p !== P[1]);
    const results = await Promise.all([
      runner.handle({ kind: 'player', playerId: writers[0]! }, { type: 'submit', payload: 'a', phaseId: phase }),
      runner.handle({ kind: 'player', playerId: writers[0]! }, { type: 'submit', payload: 'b', phaseId: phase }),
      runner.handle({ kind: 'player', playerId: writers[1]! }, { type: 'submit', payload: 'c', phaseId: phase }),
      runner.handle({ kind: 'player', playerId: writers[1]! }, { type: 'addTime' }),
      runner.handle({ kind: 'player', playerId: writers[2]! }, { type: 'addTime' }),
    ]);
    expect(results.map((r) => (r.ok ? 'ok' : r.code))).toEqual(['ok', 'alreadySubmitted', 'ok', 'ok', 'timeAlreadyAdded']);
    expect((await M.LiveState!.findOne().lean<{ version: number }>())!.version).toBe(runner.live!.version);
    // the timer runs out exactly as the last writer taps Submit: the deadline wins, drafts are kept
    await runner.handle({ kind: 'player', playerId: writers[2]! }, { type: 'draft', payload: 'typed' });
    clock.set((runner.live!.timer as { endsAt: number }).endsAt);
    const [late, due] = await Promise.all([runner.handle({ kind: 'player', playerId: writers[2]! }, { type: 'submit', payload: 'late', phaseId: phase }), runner.runDue()]);
    expect(late).toMatchObject({ ok: false, code: 'timeUp' });
    expect(due).toBe(true);
    expect((runner.live!.state as { answers: { playerId: string; payload: unknown }[] }).answers.find((a) => a.playerId === writers[2])?.payload).toBe('typed');
    expect(await runner.handle({ kind: 'player', playerId: writers[0]! }, { type: 'submit', payload: 'old', phaseId: phase })).toMatchObject({ ok: false, code: 'stalePhase' });
    // presence → disconnect popup → reconnect
    presence.disconnected(writers[0]!);
    await new Promise((r) => setTimeout(r, 50));
    expect(runner.live!.disconnects.map((d) => d.playerId)).toEqual([writers[0]]);
    presence.connected(writers[0]!);
    await new Promise((r) => setTimeout(r, 50));
    expect(runner.live!.disconnects).toEqual([]);
    // kick from tonight → the night records it
    await runner.handle({ kind: 'host' }, { type: 'kick', playerId: writers[2]!, scope: 'night' });
    const n = await M.Night!.findById(nightId).lean<{ departed: unknown[]; kicked: unknown[] }>();
    expect(n!.kicked.map(String)).toEqual([writers[2]]);
    await runner.handle({ kind: 'host' }, { type: 'endGame', mode: 'cancel' });
    await runner.backToMenu({ kind: 'host' });
    await night.join(nightId, writers[2]!, { hostApproved: true }); // host lets them back for the next tests
  });

  it('content game: history persisted idempotently; crash recovery keeps cards; completion recorded exactly once', async () => {
    const a = makeRunner();
    let live = (await a.start({ night: nightId, game: 'fishy', packs: [{ pack: fishyPack }] })) as LiveGame<ContentGameState>;
    const guesser = live.state.guesser;
    const options = [...live.state.options];
    const playthrough = live.meta!.playthrough;
    await a.handle({ kind: 'player', playerId: guesser }, { type: 'gameAction', action: { type: 'pick', drawId: options[0] } });
    live = a.live as LiveGame<ContentGameState>;
    const pickedCard = live.state.deck.draws[options[0]!]!.card;
    expect(await M.CardShown!.countDocuments({ playthrough })).toBe(1);
    expect(await M.Seen!.countDocuments({ card: pickedCard })).toBe(4); // everyone playing
    // views: options/answers hidden appropriately
    const views = a.views(P.map((id) => ({ id, names: { en: id }, color: '#000000', photo: null }) as never))!;
    expect(JSON.stringify(views.projector)).not.toMatch(/SECRET-ANSWER|SY-Q/);
    expect(JSON.stringify(views.players[guesser])).not.toMatch(/SECRET-ANSWER/);

    // "crash": a NEW runner instance resumes from MongoDB
    a.dispose();
    const b = makeRunner();
    const resumed = (await b.resumeAfterRestart()) as LiveGame<ContentGameState>;
    expect(resumed.paused).toEqual({ reason: 'crashRecovery' });
    expect(resumed.state.picked).toBe(options[0]);
    expect(resumed.state.deck.draws[options[0]!]).toEqual(live.state.deck.draws[options[0]!]); // same card, same display
    expect(await M.CardShown!.countDocuments({ playthrough })).toBe(1); // replayed persistence is idempotent
    expect(await M.Seen!.countDocuments({ card: pickedCard })).toBe(4);
    expect(await b.handle({ kind: 'player', playerId: guesser }, { type: 'resume' })).toMatchObject({ ok: true });
    // finish (score edit reaches the target) → recorded once, playthrough closed
    await b.handle({ kind: 'host' }, { type: 'editScore', scoreKey: guesser, delta: 99 });
    const recorded = async () => (await M.Night!.findById(nightId).lean<{ gamesPlayed: { resultId: string; winners: unknown[] }[] }>())!.gamesPlayed.filter((g) => g.resultId === playthrough);
    expect((await recorded()).map((g) => g.winners.map(String))).toEqual([[guesser]]);
    expect((await M.Playthrough!.findById(playthrough).lean<{ endedAt: Date | null }>())!.endedAt).not.toBeNull();
    // crash on the winner screen → the finished game is restored unchanged and NOT recorded twice
    b.dispose();
    const c = makeRunner();
    const again = await c.resumeAfterRestart();
    expect(again!.finished).toMatchObject({ winners: [guesser] });
    expect(await recorded()).toHaveLength(1);
    await c.backToMenu({ kind: 'player', playerId: guesser });
    expect(await M.LiveState!.countDocuments()).toBe(0);
    expect(await c.resumeAfterRestart()).toBeNull();
  });
});
