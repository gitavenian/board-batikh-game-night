import { GAME_KEYS } from '@board-batikh/shared';
import mongoose, { type Connection, type Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { restoreAfterCrash, type LiveGame } from '../src/modules/engine/engine';
import { MongoLiveStateStore, StaleLiveStateError } from '../src/modules/engine/live-state-store';
import { DELETED_PLAYER_LABEL, HistoryService, nightChampions } from '../src/modules/night/history.service';
import { DenyAllHostAuthorizer, type HostAction, type HostApproval, type HostAuthorizer } from '../src/modules/night/host-authorizer';
import { NightError, NightService, type EndStep } from '../src/modules/night/night.service';
import { SessionService } from '../src/modules/night/session.service';
import { TrackingService } from '../src/modules/night/tracking.service';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** Night / Session / Tracking / History services — SYNTHETIC data on an isolated test database. */
const mongoUp = inject('mongoAvailable');

/** TEST-ONLY authorizer: approves only a proof bound to exactly this action, night and player. */
class BoundTestHostAuthorizer implements HostAuthorizer {
  async verify(approval: HostApproval | undefined, action: HostAction): Promise<boolean> {
    return approval?.proof === BoundTestHostAuthorizer.proofFor(action);
  }
  static proofFor(action: HostAction): string {
    return `synthetic-host:${action.type}:${action.nightId}:${action.playerId}`;
  }
}
const host = (type: HostAction['type'], nightId: unknown, playerId: unknown): HostApproval => ({ proof: BoundTestHostAuthorizer.proofFor({ type, nightId: String(nightId), playerId: String(playerId) }) });

describe.skipIf(!mongoUp)('night and session services (isolated test database)', () => {
  let conn: Connection;
  let M: Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const P: Record<string, string> = {};
  const C: Record<string, string> = {};
  const services = (authorizer: HostAuthorizer = new BoundTestHostAuthorizer()) => {
    const night = new NightService(M.Night!, M.DeviceSession!, M.LiveState!, M.Player!, M.Game!);
    return { night, session: new SessionService(M.DeviceSession!, M.Night!, night, authorizer), tracking: new TrackingService(M.Seen!, M.Asked!), history: new HistoryService(M.Night!, M.Player!, M.Game!) };
  };
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (e) {
      return e instanceof NightError ? e.code : (e as Error).name;
    }
  };
  const token = (n: number) => `synthetic-device-token-${String(n).padStart(4, '0')}-xxxxxxxxxxxx`;
  const live = (version: number): LiveGame => ({ version, updatedAt: Date.now(), timer: { kind: 'none' } } as unknown as LiveGame);
  /** Host-approved first claim (the normal way a player enters a night). */
  const admit = (s: ReturnType<typeof services>, nightId: unknown, playerId: string, t: string) => s.session.claim(String(nightId), playerId, t, host('claimProfile', nightId, playerId));

  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    expect(conn.db!.databaseName).toMatch(/^board_batikh_test_/);
    M = conn.models as typeof M;
    await Promise.all(Object.values(M).map((m) => m.init()));
    for (const [k, en] of [['a', 'Synthetic A'], ['b', 'Synthetic B'], ['c', 'Synthetic C'], ['d', 'Synthetic D']] as const) {
      P[k] = String((await M.Player!.create({ names: { en }, color: '#101010', pronoun: 'she' }))._id);
    }
    for (const key of GAME_KEYS) await M.Game!.create({ key, displayName: `Synthetic ${key}`, sticker: new mongoose.Types.ObjectId() });
    const [fp, ep] = await M.Pack!.create([
      { game: 'fishy', language: 'en', style: 'S', name: 'Fishy - English - Synthetic' },
      { game: 'eay', language: 'en', style: 'S', name: 'EAY - English - Synthetic' },
    ]);
    for (const [k, doc] of [
      ['f1', { cardId: 'SF-Q001', pack: fp._id, game: 'fishy', cardType: 'question', text: 'Synthetic one?', answer: 'one' }],
      ['f2', { cardId: 'SF-Q002', pack: fp._id, game: 'fishy', cardType: 'question', text: 'Synthetic two?', answer: 'two' }],
      ['f3', { cardId: 'SF-Q003', pack: fp._id, game: 'fishy', cardType: 'question', text: 'Synthetic three?', answer: 'three' }],
      ['e1', { cardId: 'SE-Q001', pack: ep._id, game: 'eay', cardType: 'question', text: 'What did {player} test?', tone: 'general' }],
    ] as const) C[k] = String((await M.Card!.create(doc))._id);
  });
  beforeEach(async () => {
    for (const m of ['Night', 'DeviceSession', 'LiveState', 'Seen', 'Asked']) await M[m]!.deleteMany({});
  });
  afterAll(async () => {
    if (conn) await dropAndClose(conn);
  });

  it('nothing is accepted before startup recovery; only one night can be opened, even concurrently', async () => {
    const { night } = services();
    expect(await code(night.openNight({ isTest: false }))).toBe('notReady');
    await night.recoverOnStartup();
    const results = await Promise.all([night.openNight({ isTest: false }).then(() => 'ok', (e) => (e as NightError).code), night.openNight({ isTest: true }).then(() => 'ok', (e) => (e as NightError).code)]);
    expect(results.sort()).toEqual(['alreadyOpen', 'ok']);
    expect(await M.Night!.countDocuments()).toBe(1);
  });

  it('first claim of a profile needs a VERIFIED host approval; claims without it create nothing', async () => {
    const s = services();
    await s.night.recoverOnStartup();
    const n = await s.night.openNight({ isTest: false });
    expect(await s.session.claim(n._id, P.a!, token(1))).toEqual({ status: 'approvalRequired', reason: 'firstClaim' });
    expect(await s.session.claim(n._id, P.a!, token(1), { proof: 'forged' })).toEqual({ status: 'approvalRequired', reason: 'firstClaim' });
    expect(await s.session.claim(n._id, P.a!, token(1), host('claimProfile', n._id, P.b))).toEqual({ status: 'approvalRequired', reason: 'firstClaim' }); // approval for someone else
    expect(await M.DeviceSession!.countDocuments()).toBe(0);
    expect((await M.Night!.findById(n._id).lean<{ players: unknown[] }>())!.players).toHaveLength(0);
    expect(await code(s.night.join(n._id, P.a!, { hostApproved: false }))).toBe('approvalRequired');
    expect(await admit(s, n._id, P.a!, token(1))).toMatchObject({ status: 'claimed', joinIndex: 0, rejoined: false });
    expect(await s.session.hello(token(1))).toMatchObject({ playerId: P.a }); // valid token reconnects automatically

    // The production authorizer denies everything until host authentication exists.
    const prod = services(new DenyAllHostAuthorizer());
    await prod.night.recoverOnStartup();
    expect(await prod.session.claim(n._id, P.b!, token(2), host('claimProfile', n._id, P.b))).toEqual({ status: 'approvalRequired', reason: 'firstClaim' });
  });

  it('voluntary leave: free return in the original join order; kicked from tonight: host approval needed; history kept', async () => {
    const s = services();
    await s.night.recoverOnStartup();
    const n = await s.night.openNight({ isTest: false });
    for (const [i, p] of [P.a!, P.b!, P.c!].entries()) await admit(s, n._id, p, token(i));
    await s.night.recordGame(n._id, { resultId: 'w1', gameKey: 'cah', winners: [P.b!] });

    expect(await s.night.leave(n._id, P.b!)).toEqual({ sessionRevoked: true }); // voluntary
    expect(await s.session.hello(token(1))).toBeNull(); // revoked
    expect(await s.session.claim(n._id, P.b!, token(11))).toMatchObject({ status: 'claimed', joinIndex: 1, rejoined: true }); // no approval needed

    expect(await s.night.leave(n._id, P.c!, { kickedTonight: true })).toEqual({ sessionRevoked: true });
    expect(await s.session.claim(n._id, P.c!, token(12))).toEqual({ status: 'approvalRequired', reason: 'kickedTonight' });
    expect(await s.session.claim(n._id, P.c!, token(12), host('claimProfile', n._id, P.c))).toEqual({ status: 'approvalRequired', reason: 'kickedTonight' }); // wrong action
    expect(await code(s.night.join(n._id, P.c!, { hostApproved: false }))).toBe('approvalRequired');
    expect(await s.session.claim(n._id, P.c!, token(12), host('rejoinKicked', n._id, P.c))).toMatchObject({ status: 'claimed', joinIndex: 2, rejoined: true });

    const doc = await M.Night!.findById(n._id).lean<{ players: unknown[]; departed: unknown[]; kicked: unknown[]; gamesPlayed: { winners: unknown[] }[] }>();
    expect(doc!.players.map(String)).toEqual([P.a, P.b, P.c]); // membership + join order
    expect(doc!.departed).toEqual([]);
    expect(doc!.kicked).toEqual([]);
    expect(doc!.gamesPlayed[0]!.winners.map(String)).toEqual([P.b]); // earned win kept
    expect(await s.night.join(n._id, P.a!, { hostApproved: false })).toEqual({ status: 'alreadyActive', joinIndex: 0 }); // duplicate action
    expect(await code(s.night.leave(n._id, P.d!))).toBe('notMember');
  });

  it('starter rotation: skips absent/ineligible players in join order; Quiplash/Wavelength do not advance it', async () => {
    const s = services();
    await s.night.recoverOnStartup();
    const n = await s.night.openNight({ isTest: false });
    for (const p of [P.a!, P.b!, P.c!]) await s.night.join(n._id, p, { hostApproved: true });
    const all = [P.a!, P.b!, P.c!];
    expect(await s.night.pickStarter(n._id, 'cah', all)).toBe(P.a);
    expect(await s.night.pickStarter(n._id, 'quiplash', all)).toBeNull();
    expect(await s.night.pickStarter(n._id, 'wavelength', all)).toBeNull();
    await s.night.leave(n._id, P.b!); // B left tonight → not eligible
    expect(await s.night.pickStarter(n._id, 'herd', all)).toBe(P.c);
    expect(await s.night.pickStarter(n._id, 'fishy', [P.a!, P.c!])).toBe(P.a); // wraps around
    expect((await M.Night!.findById(n._id).lean<{ players: unknown[] }>())!.players.map(String)).toEqual(all);
  });

  it('results: winners must be members; duplicate results ignored; cancelled games; Wavelength team; champion ties', async () => {
    const s = services();
    await s.night.recoverOnStartup();
    const n = await s.night.openNight({ isTest: false });
    for (const p of [P.a!, P.b!, P.c!]) await s.night.join(n._id, p, { hostApproved: true });
    expect(await code(s.night.recordGame(n._id, { resultId: 'r0', gameKey: 'cah', winners: [P.d!] }))).toBe('invalid'); // not a member
    expect(await s.night.recordGame(n._id, { resultId: 'r1', gameKey: 'cah', winners: [P.a!] })).toEqual({ recorded: true });
    expect(await s.night.recordGame(n._id, { resultId: 'r1', gameKey: 'cah', winners: [P.a!] })).toEqual({ recorded: false }); // duplicate action
    await s.night.recordGame(n._id, { resultId: 'r2', gameKey: 'herd', winners: [], cancelled: true });
    expect(await code(s.night.recordGame(n._id, { resultId: 'r3', gameKey: 'wavelength', winners: [P.b!, P.c!] }))).toBe('invalid'); // team name required
    await s.night.recordGame(n._id, { resultId: 'r3', gameKey: 'wavelength', winners: [P.b!, P.c!], teamName: 'Team Synthetic' });
    await s.night.leave(n._id, P.a!); // leaving keeps earned wins
    const sum = await s.history.nightSummary(n._id);
    expect(sum!.games.map((g) => [g.gameKey, g.cancelled, g.winners.length])).toEqual([['cah', false, 1], ['herd', true, 0], ['wavelength', false, 2]]);
    expect(sum!.champions.map((c) => c.playerId).sort()).toEqual([P.a, P.b, P.c].sort()); // tie → all crowned
    expect(nightChampions([{ winners: [1, 2] }, { winners: [1] }, { winners: [], cancelled: true }])).toEqual({ players: ['1'], wins: 2 });
  });

  it('End night (real): history kept, sessions deleted, live state cleared; deleted players keep their reference', async () => {
    const s = services();
    await s.night.recoverOnStartup();
    const ghost = await M.Player!.create({ names: { en: 'Synthetic Ghost' }, color: '#202020', pronoun: 'he' });
    const n = await s.night.openNight({ isTest: false });
    await admit(s, n._id, P.a!, token(1));
    await admit(s, n._id, String(ghost._id), token(2));
    await s.night.recordGame(n._id, { resultId: 'g1', gameKey: 'cah', winners: [String(ghost._id)] });
    await new MongoLiveStateStore(M.LiveState!, M.Night!, n._id).save(live(0));
    expect(await code(s.night.assertPlayerDeletable(ghost._id))).toBe('playerInUnfinishedNight');
    expect(await s.night.endNight(n._id)).toEqual({ kept: true, alreadyEnded: false });
    expect(await s.night.endNight(n._id)).toEqual({ kept: true, alreadyEnded: true }); // retry-safe
    expect(await M.DeviceSession!.countDocuments()).toBe(0);
    expect(await M.LiveState!.countDocuments()).toBe(0);
    expect(await M.Night!.findById(n._id).lean()).toMatchObject({ status: 'ended', isTest: false, ending: null });
    await s.night.assertPlayerDeletable(ghost._id); // allowed now
    await M.Player!.deleteOne({ _id: ghost._id }); // (deletion service not built — simulated)
    expect(await s.history.allTimeWins()).toEqual([{ playerId: String(ghost._id), name: DELETED_PLAYER_LABEL, deleted: true, wins: 1, byGame: { cah: 1 } }]);
    expect((await s.history.nightSummary(n._id))!.games[0]!.winners[0]).toMatchObject({ name: DELETED_PLAYER_LABEL });
    expect(await s.history.realNights()).toHaveLength(1);
  });

  it('Test switch: the value at End night decides; test nights are deleted but Seen/Asked are kept', async () => {
    const s = services();
    await s.night.recoverOnStartup();
    const n = await s.night.openNight({ isTest: false });
    await admit(s, n._id, P.a!, token(1));
    await s.night.join(n._id, P.b!, { hostApproved: true });
    await s.night.recordGame(n._id, { resultId: 't1', gameKey: 'cah', winners: [P.a!] });
    await s.tracking.markSeen(C.f1!, [P.a!, P.b!]);
    await s.tracking.markAsked(C.e1!, P.b!);
    await s.night.setTestMode(n._id, true);
    await s.night.setTestMode(n._id, false);
    await s.night.setTestMode(n._id, true); // final choice: test
    expect(await s.night.endNight(n._id)).toEqual({ kept: false, alreadyEnded: false });
    expect(await M.Night!.countDocuments()).toBe(0);
    expect(await M.DeviceSession!.countDocuments()).toBe(0);
    expect(await s.history.allTimeWins()).toEqual([]); // no history or earned stickers
    expect(await M.Seen!.countDocuments()).toBe(2);
    expect(await M.Asked!.countDocuments()).toBe(1);
  });

  for (const step of ['marked', 'liveStateCleared', 'sessionsDeleted'] as EndStep[]) {
    it(`interrupted End night after "${step}": startup recovery finishes it before anything else`, async () => {
      const first = services();
      await first.night.recoverOnStartup();
      const n = await first.night.openNight({ isTest: false });
      await admit(first, n._id, P.a!, token(1));
      await first.night.recordGame(n._id, { resultId: 'x1', gameKey: 'cah', winners: [P.a!] });
      await new MongoLiveStateStore(M.LiveState!, M.Night!, n._id).save(live(0));
      await first.night.setTestMode(n._id, false);
      expect(
        await code(
          first.night.endNight(n._id, {
            afterStep: (st) => {
              if (st === step) throw new Error(`simulated crash after ${st}`);
            },
          }),
        ),
      ).toBe('Error');
      // While ending: still the one unfinished night; changes and new nights refused.
      expect(await code(first.night.openNight({ isTest: false }))).toBe('alreadyOpen');
      expect(await code(first.night.setTestMode(n._id, true))).toBe('ending');
      expect(await code(admit(first, n._id, P.b!, token(2)))).toBe('ending');
      expect(await code(new MongoLiveStateStore(M.LiveState!, M.Night!, n._id).save(live(5)))).toBe(step === 'marked' ? 'ok' : 'StaleLiveStateError');

      const restarted = services(); // server restart
      expect(await code(restarted.night.openNight({ isTest: false }))).toBe('notReady');
      const report = await restarted.night.recoverOnStartup();
      expect(report.endingsFinished).toEqual([String(n._id)]);
      expect(await M.Night!.findById(n._id).lean()).toMatchObject({ status: 'ended', isTest: false });
      expect(await M.DeviceSession!.countDocuments()).toBe(0);
      expect(await M.LiveState!.countDocuments()).toBe(0);
      expect(await code(restarted.night.openNight({ isTest: true }))).toBe('ok');
    });
  }

  it('the real/test choice is captured when ending begins (a test night interrupted mid-ending is still deleted)', async () => {
    const first = services();
    await first.night.recoverOnStartup();
    const n = await first.night.openNight({ isTest: true });
    await first.night.join(n._id, P.a!, { hostApproved: true });
    await code(first.night.endNight(n._id, { afterStep: () => Promise.reject(new Error('crash')) }));
    await M.Night!.updateOne({ _id: n._id }, { $set: { isTest: false } }); // a late, stray flag change
    const restarted = services();
    await restarted.night.recoverOnStartup();
    expect(await M.Night!.countDocuments()).toBe(0); // the captured choice (test) wins
  });

  it('take-over: needs the current phone (its valid token) or a verified host approval; old token invalidated', async () => {
    const s = services();
    await s.night.recoverOnStartup();
    const n = await s.night.openNight({ isTest: false });
    const [t1, t2, t3] = [SessionService.newToken(), SessionService.newToken(), SessionService.newToken()];
    expect(t1).not.toBe(t2);
    await admit(s, n._id, P.a!, t1);
    expect(await s.session.claim(n._id, P.a!, t1)).toMatchObject({ status: 'resumed' }); // same device again
    expect(await s.session.claim(n._id, P.a!, t2)).toEqual({ status: 'takeoverRequired' }); // request alone: no session
    expect(await s.session.hello(t2)).toBeNull(); // …and no access
    expect(await code(admit(s, n._id, P.b!, t1))).toBe('invalid'); // token already in use

    expect(await code(s.session.takeOver(n._id, P.a!, t2, { currentDeviceToken: t3 }))).toBe('notAuthorized'); // not the current phone
    expect(await code(s.session.takeOver(n._id, P.a!, t2, { host: { proof: 'forged' } }))).toBe('notAuthorized');
    expect(await code(s.session.takeOver(n._id, P.a!, t2, { host: host('claimProfile', n._id, P.a) }))).toBe('notAuthorized'); // wrong action
    expect(await s.session.hello(t1)).toMatchObject({ playerId: P.a }); // still the old phone

    await s.session.takeOver(n._id, P.a!, t2, { currentDeviceToken: t1 }); // approved by the current phone
    expect(await s.session.hello(t1)).toBeNull(); // old token invalid
    expect(await s.session.hello(t2)).toMatchObject({ playerId: P.a, nightId: String(n._id) });
    expect(await code(s.session.takeOver(n._id, P.a!, t3, { currentDeviceToken: t1 }))).toBe('notAuthorized'); // a replaced phone can't approve anymore

    await s.session.takeOver(n._id, P.a!, t3, { host: host('takeover', n._id, P.a) }); // old phone unavailable → host
    expect(await s.session.hello(t2)).toBeNull();
    expect(await s.session.hello(t3)).toMatchObject({ playerId: P.a });
    expect(await M.DeviceSession!.countDocuments({ player: P.a })).toBe(1);
    const stored = await M.DeviceSession!.findOne({}).select('+tokenHash').lean<{ tokenHash: string }>();
    expect(stored!.tokenHash).not.toContain(t3);
    expect(await code(s.session.takeOver(n._id, P.b!, t1, { currentDeviceToken: t3 }))).toBe('noSession'); // B has no session
    const prod = services(new DenyAllHostAuthorizer());
    await prod.night.recoverOnStartup();
    expect(await code(prod.session.takeOver(n._id, P.a!, SessionService.newToken(), { host: host('takeover', n._id, P.a) }))).toBe('notAuthorized');
    expect(await s.session.hello('short')).toBeNull();
    await s.night.endNight(n._id);
    expect(await s.session.hello(t3)).toBeNull();
  });

  it('live state: one night, only newer versions, stale/delayed saves rejected, never recreated after End night', async () => {
    const s = services();
    await s.night.recoverOnStartup();
    const n = await s.night.openNight({ isTest: false });
    const store = new MongoLiveStateStore(M.LiveState!, M.Night!, n._id);
    await store.save(live(0));
    expect(await code(store.save(live(0)))).toBe('StaleLiveStateError'); // same version
    await store.save(live(2));
    expect(await code(store.save(live(1)))).toBe('StaleLiveStateError'); // older
    const other = new MongoLiveStateStore(M.LiveState!, M.Night!, new mongoose.Types.ObjectId());
    expect(await code(other.save(live(9)))).toBe('StaleLiveStateError'); // another night
    expect(await other.load()).toBeNull();

    // Crash resume comes back paused as a NEWER version, so its save is accepted.
    const saved = { ...live(2), timer: { kind: 'running', endsAt: Date.now() + 5000 }, finished: null, countdown: null, paused: null } as unknown as LiveGame;
    const restored = restoreAfterCrash(saved);
    expect(restored.version).toBe(3);
    expect(restored.paused).toEqual({ reason: 'crashRecovery' });
    await store.save(restored);

    await s.night.endNight(n._id);
    expect(await code(store.save(live(10)))).toBe('StaleLiveStateError'); // delayed save after End night
    expect(await M.LiveState!.countDocuments()).toBe(0);
    expect((await store.save(live(11)).catch((e: Error) => e)) instanceof StaleLiveStateError).toBe(true);
  });

  it('recovery removes a leftover live state and stale sessions that belong to no unfinished night', async () => {
    await M.LiveState!.create({ night: new mongoose.Types.ObjectId(), version: 4, state: {} });
    await conn.db!.collection('devicesessions').insertOne({ tokenHash: 'a'.repeat(64), player: new mongoose.Types.ObjectId(), night: new mongoose.Types.ObjectId() });
    const { night } = services();
    const r = await night.recoverOnStartup();
    expect(r).toMatchObject({ orphanLiveStateRemoved: true, orphanSessionsRemoved: 1, unfinishedNight: null });
    expect(await M.LiveState!.countDocuments()).toBe(0);
  });

  it('tracking: picked question Seen by everyone playing (not the other option); Guesser/tiebreak eligibility; Asked per subject', async () => {
    const { tracking } = services();
    expect(await tracking.markSeen(C.f1!, [P.a!, P.b!, P.c!])).toEqual({ added: 3 }); // Guesser A picked f1 (f2 was the other option)
    expect(await tracking.markSeen(C.f1!, [P.a!, P.b!])).toEqual({ added: 0 }); // duplicate action harmless
    expect(await tracking.unseenBy([P.a!], [C.f1!, C.f2!, C.f3!])).toEqual([C.f2, C.f3]); // f2 not marked
    await tracking.markSeen(C.f2!, [P.b!]);
    expect(await tracking.unseenBy([P.a!, P.b!], [C.f1!, C.f2!, C.f3!])).toEqual([C.f3]); // tiebreak: unseen by all tied
    expect(await tracking.markAsked(C.e1!, P.a!)).toEqual({ added: true });
    expect(await tracking.markAsked(C.e1!, P.a!)).toEqual({ added: false });
    expect(await tracking.unaskedAbout(P.a!, [C.e1!])).toEqual([]);
    expect(await tracking.unaskedAbout(P.b!, [C.e1!])).toEqual([C.e1]);
    expect(await tracking.resetSeen(P.b!)).toBe(2);
    expect(await tracking.resetAsked()).toBe(1);
  });
});
