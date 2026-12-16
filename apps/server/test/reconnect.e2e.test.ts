import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hashPassphrase } from '../src/modules/auth/passphrase';
import { hashDeviceToken } from '../src/modules/night/schemas/device-session.schema';
import { SessionService } from '../src/modules/night/session.service';
import { CorsIoAdapter } from '../src/modules/realtime/cors-io.adapter';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';

/**
 * SYS-01…04 (2026-12-13): returning phones, approval de-duplication and setup-owner reconnects, over real
 * Socket.IO (isolated board_batikh_test_* database, SYNTHETIC players, synthetic passphrase).
 * Server restart with the same token is covered by restart.e2e / gameplay.e2e.
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-123';

type View = { screen: string; players: { id: string; connected: boolean }[]; game?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Pending = { requestId: string; action: string; playerId: string | null };

describe.skipIf(!mongoUp)('reconnect, take-over and approvals (e2e)', () => {
  const db = allocateTestDbName();
  let app: INestApplication;
  let base = '';
  let conn: Connection;
  let cookie = '';
  let host: Socket;
  const open: Socket[] = [];
  const views = new Map<Socket, View[]>();
  const hostViews: { pending: Pending[] }[] = [];
  const P: Record<string, string> = {};
  const T: Record<string, string> = {};
  const S: Record<string, Socket> = {};
  const tok = () => SessionService.newToken();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const once = <R = unknown>(s: Socket, event: string, ms = 4000) =>
    new Promise<R>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
      s.once(event, (d: R) => {
        clearTimeout(timer);
        resolve(d);
      });
    });
  /** Resolves false if `event` does NOT arrive within `ms`. */
  const arrives = (s: Socket, event: string, ms = 600) =>
    new Promise<boolean>((resolve) => {
      const h = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        s.off(event, h);
        resolve(false);
      }, ms);
      s.once(event, h);
    });
  const phone = (token: string) => {
    const s = io(`${base}/play`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN }, auth: { token }, reconnection: false, forceNew: true });
    open.push(s);
    views.set(s, []);
    s.on('view', (v: View) => views.get(s)!.push(v));
    return s;
  };
  const connectPhone = async (token: string) => {
    const s = phone(token);
    const id = await once<{ status: string; playerId?: string }>(s, 'identity');
    return { s, id };
  };
  async function until(s: Socket, pred: (v: View) => boolean, ms = 6000): Promise<View> {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const v = views.get(s)!.at(-1);
      if (v && pred(v)) return v;
      await sleep(20);
    }
    throw new Error(`no matching view (last: ${JSON.stringify(views.get(s)!.at(-1))?.slice(0, 300)})`);
  }
  async function hostPending(pred: (p: Pending[]) => boolean, ms = 4000): Promise<Pending[]> {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const v = hostViews.at(-1);
      if (v && pred(v.pending)) return v.pending;
      await sleep(20);
    }
    throw new Error(`no matching host view (last: ${JSON.stringify(hostViews.at(-1)?.pending)})`);
  }
  async function admit(key: string) {
    T[key] = tok();
    const { s, id } = await connectPhone(T[key]!);
    expect(id).toEqual({ status: 'anonymous' });
    s.emit('claimPlayer', { playerId: P[key] });
    const pending = await once<{ requestId: string }>(s, 'claimPending');
    host.emit('approvePlayer', { requestId: pending.requestId });
    expect(await once(s, 'identity')).toEqual({ status: 'active', playerId: P[key] });
    S[key] = s;
  }
  const closeAndWait = async (s: Socket) => {
    s.close();
    await sleep(150);
  };

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_SERVER_URI;
    process.env.MONGODB_TEST_DB = db;
    process.env.NODE_ENV = 'test';
    process.env.WEB_ORIGINS = ORIGIN;
    process.env.NIGHT_MODE = 'laptop';
    process.env.HOST_PASSPHRASE_HASH = await hashPassphrase(PASS);
    process.env.SOCKET_RATE_LIMIT = '200';
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useWebSocketAdapter(new CorsIoAdapter(app, [ORIGIN]));
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    conn = app.get<Connection>(getConnectionToken());
    for (const k of ['a', 'b', 'c', 'd', 'e']) {
      const doc = await conn.db!.collection('players').insertOne({ names: { en: `Synthetic ${k}`, ar: null, hy: null }, color: '#202020', pronoun: 'he', active: true, isAdmin: false, createdAt: new Date(), updatedAt: new Date() });
      P[k] = String(doc.insertedId);
    }
    const login = await fetch(`${base}/auth/host/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ passphrase: PASS }) });
    cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    host = io(`${base}/host`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN, cookie }, reconnection: false, forceNew: true });
    open.push(host);
    views.set(host, []);
    host.on('view', (v: View) => views.get(host)!.push(v));
    host.on('hostView', (v: { pending: Pending[] }) => hostViews.push(v));
    host.emit('openNight', { isTest: true });
    await once(host, 'hostView');
    for (const k of ['a', 'b', 'c', 'd']) await admit(k);
  }, APP_WARMUP_TIMEOUT_MS);

  afterAll(async () => {
    for (const s of open) s.close();
    await app?.close();
    await dropTestDatabase(db);
    delete process.env.HOST_PASSPHRASE_HASH;
    delete process.env.SOCKET_RATE_LIMIT;
  });

  it('SYS-01: the same token reconnects as the same player — no take-over, no request; tapping the avatar again just resumes', async () => {
    await closeAndWait(S.a!);
    const back = await connectPhone(T.a!);
    expect(back.id).toEqual({ status: 'active', playerId: P.a });
    await until(back.s, (v) => v.screen === 'menu' && v.players.some((p) => p.id === P.a && p.connected));
    const takeover = arrives(back.s, 'takeoverRequired');
    const pending = arrives(back.s, 'claimPending');
    back.s.emit('claimPlayer', { playerId: P.a }); // the phone shows its avatar list by mistake → still itself
    expect(await takeover).toBe(false);
    expect(await pending).toBe(false);
    expect(hostViews.at(-1)!.pending).toEqual([]);
    S.a = back.s;
  });

  it('a NEW token for an active player still needs a take-over (and gets nothing before approval)', async () => {
    const stranger = await connectPhone(tok());
    expect(stranger.id).toEqual({ status: 'anonymous' });
    stranger.s.emit('claimPlayer', { playerId: P.a });
    expect(await once(stranger.s, 'takeoverRequired')).toEqual({ playerId: P.a });
    stranger.s.close();
  });

  it('SYS-03: repeated requests from one device → one entry; a second device supersedes the first (one actionable entry); payloads carry no secrets', async () => {
    const t1 = tok();
    const d1 = await connectPhone(t1);
    const prompts: { requestId: string; expiresInMs?: number }[] = [];
    S.b!.on('takeoverRequest', (p: { requestId: string; expiresInMs?: number }) => prompts.push(p));
    d1.s.emit('confirmTakeover', { playerId: P.b });
    const first = await once<{ requestId: string; reason: string; expiresInMs: number }>(d1.s, 'claimPending');
    d1.s.emit('confirmTakeover', { playerId: P.b }); // double tap / repeated request
    const again = await once<{ requestId: string }>(d1.s, 'claimPending');
    expect(again.requestId).toBe(first.requestId);
    let pending = await hostPending((p) => p.some((r) => r.requestId === first.requestId));
    expect(pending.filter((r) => r.playerId === P.b)).toHaveLength(1);

    // a genuinely different device asks for the same player: the older request is superseded
    const t2 = tok();
    const d2 = await connectPhone(t2);
    const superseded = once<{ requestId: string; reason: string }>(d1.s, 'claimRejected');
    const closed = once<{ requestId: string }>(S.b!, 'takeoverRequestClosed');
    d2.s.emit('confirmTakeover', { playerId: P.b });
    const second = await once<{ requestId: string }>(d2.s, 'claimPending');
    expect(await superseded).toEqual({ requestId: first.requestId, reason: 'superseded' });
    expect(await closed).toEqual({ requestId: first.requestId });
    pending = await hostPending((p) => p.some((r) => r.requestId === second.requestId));
    expect(pending.filter((r) => r.playerId === P.b).map((r) => r.requestId)).toEqual([second.requestId]);
    // the old (superseded) request can no longer be approved by anyone
    S.b!.emit('approveTakeover', { requestId: first.requestId });
    expect(await once(S.b!, 'rejected')).toMatchObject({ code: 'notAllowed' });

    // nothing identifying a device (raw token / hash) in any approval payload
    const everything = JSON.stringify({ hostViews, prompts, first, second });
    for (const t of [t1, t2, T.b!]) {
      expect(everything).not.toContain(t);
      expect(everything).not.toContain(hashDeviceToken(t));
    }
    expect(Object.keys(pending[0]!).sort()).toEqual(['action', 'color', 'expiresAt', 'hidden', 'isNew', 'name', 'nightsPlayed', 'photoUrl', 'playerId', 'requestId']);
    expect(Object.keys(prompts.at(-1)!).sort()).toEqual(['expiresInMs', 'requestId']);

    // reject is idempotent: second reject / approve of a rejected request change nothing and don't throw
    const rejected = once<{ requestId: string }>(d2.s, 'claimRejected');
    S.b!.emit('rejectTakeover', { requestId: second.requestId });
    expect(await rejected).toEqual({ requestId: second.requestId });
    S.b!.emit('rejectTakeover', { requestId: second.requestId });
    host.emit('rejectPlayer', { requestId: second.requestId });
    expect(await once(host, 'rejected')).toMatchObject({ code: 'notAllowed', event: 'rejectPlayer' });
    host.emit('approvePlayer', { requestId: second.requestId });
    expect(await once(host, 'rejected')).toMatchObject({ code: 'notAllowed', event: 'approvePlayer' });
    await hostPending((p) => p.every((r) => r.playerId !== P.b));
    expect((await connectPhone(T.b!)).id).toEqual({ status: 'active', playerId: P.b }); // B still owns its seat
    S.b!.off('takeoverRequest');
    d1.s.close();
    d2.s.close();
  });

  it('approve is idempotent; other requests for the player are removed once a take-over completes', async () => {
    const newPhone = await connectPhone(tok());
    newPhone.s.emit('confirmTakeover', { playerId: P.c });
    const req = await once<{ requestId: string }>(newPhone.s, 'claimPending');
    await hostPending((p) => p.some((r) => r.requestId === req.requestId));
    const errors: unknown[] = [];
    host.on('rejected', (r) => errors.push(r));
    const replaced = once(S.c!, 'replaced');
    host.emit('approvePlayer', { requestId: req.requestId });
    host.emit('approvePlayer', { requestId: req.requestId }); // double click
    expect(await once(newPhone.s, 'identity')).toEqual({ status: 'active', playerId: P.c });
    await replaced;
    await hostPending((p) => p.length === 0);
    await sleep(200);
    host.off('rejected');
    expect(errors).toHaveLength(1); // the second click is refused, nothing else happens
    S.c = newPhone.s;
  });

  it('the approving phone that reconnects is shown the take-over prompt again; a phone offline at approval time is dropped from the list', async () => {
    const asker = await connectPhone(tok());
    asker.s.emit('confirmTakeover', { playerId: P.d });
    const req = await once<{ requestId: string }>(asker.s, 'claimPending');
    await closeAndWait(S.d!); // the current phone reloads / locks
    const back = phone(T.d!);
    const prompt = once<{ requestId: string }>(back, 'takeoverRequest');
    expect(await once(back, 'identity')).toEqual({ status: 'active', playerId: P.d });
    expect((await prompt).requestId).toBe(req.requestId);
    S.d = back;

    // the asking phone goes away before anyone answers: approving it now drops it (nothing moves)
    await closeAndWait(asker.s);
    host.emit('approvePlayer', { requestId: req.requestId });
    expect(await once(host, 'rejected')).toMatchObject({ code: 'notAllowed', message: 'requesterGone' });
    await hostPending((p) => p.every((r) => r.requestId !== req.requestId));
    expect((await connectPhone(T.d!)).id).toEqual({ status: 'active', playerId: P.d });
  });

  it('obsolete requests are removed when the player comes back on the original device (voluntary leave + transfer request)', async () => {
    S.d!.emit('leaveNight', {});
    expect(await once(S.d!, 'identity')).toEqual({ status: 'returnOnly', playerId: P.d });
    // Leave tonight is NOT silently undone: the same token reconnects as return-only (Come back), never active
    await closeAndWait(S.d!);
    const reopened = await connectPhone(T.d!);
    expect(reopened.id).toEqual({ status: 'returnOnly', playerId: P.d });
    reopened.s.emit('submit', { payload: 'x' });
    expect(await once(reopened.s, 'rejected')).toMatchObject({ code: 'notAllowed' });
    S.d = reopened.s;

    const other = await connectPhone(tok());
    other.s.emit('claimPlayer', { playerId: P.d });
    await once(other.s, 'transferRequired');
    other.s.emit('confirmTakeover', { playerId: P.d });
    const req = await once<{ requestId: string }>(other.s, 'claimPending');
    await hostPending((p) => p.some((r) => r.requestId === req.requestId && r.action === 'returnTransfer'));
    const over = once<{ requestId: string; reason: string }>(other.s, 'claimRejected');
    S.d!.emit('claimPlayer', { playerId: P.d }); // "Come back" on the original phone
    expect(await once(S.d!, 'identity')).toEqual({ status: 'active', playerId: P.d });
    expect(await over).toEqual({ requestId: req.requestId, reason: 'superseded' });
    await hostPending((p) => p.every((r) => r.requestId !== req.requestId));
    other.s.close();
  });

  it('expired requests disappear from the laptop list (approval TTL)', async () => {
    // covered with a fake clock in auth.unit.test.ts (ApprovalService prune); here: the list is per player
    const pending = hostViews.at(-1)!.pending;
    const perPlayer = new Map<string, number>();
    for (const r of pending) if (r.playerId) perPlayer.set(r.playerId, (perPlayer.get(r.playerId) ?? 0) + 1);
    expect([...perPlayer.values()].every((n) => n === 1)).toBe(true);
  });

  it('SYS-02: the Wavelength setup owner drops out and comes back with the same token → same setup (settings, team names, assignments)', async () => {
    await until(host, (v) => v.screen === 'menu' && v.players.length === 4 && v.players.every((p) => p.connected));
    S.a!.emit('pickGame', { game: 'wavelength' });
    let setup = (await until(S.a!, (v) => v.screen === 'setup' && v.game?.setup?.game === 'wavelength' && v.game.setup.owner === P.a && Array.isArray(v.game.setup.teams))).game.setup;
    S.a!.emit('changeSetting', { key: 'teamName', value: { index: 0, name: 'Synthetic Owls' } });
    S.a!.emit('changeSetting', { key: 'teamName', value: { index: 1, name: 'Synthetic Foxes' } });
    // WL-TEAMS-01 (2026-12-16): 2 v 2 → a plain move would make 3 v 1 and is refused; only the setup owner changes teams
    const ownerTeam = (setup.teams as { members: string[] }[]).findIndex((t) => t.members.includes(P.a!));
    const opposite = (setup.teams as { members: string[] }[])[1 - ownerTeam]!.members[0]!;
    S.a!.emit('changeSetting', { key: 'teamMove', value: { player: P.a } });
    expect(await once(S.a!, 'rejected')).toMatchObject({ code: 'notAllowed', message: 'teamsUnbalanced' });
    const notOwner = [S.b!, S.c!, S.d!].find(Boolean)!;
    notOwner.emit('changeSetting', { key: 'teamSwap', value: { a: P.a, b: opposite } });
    expect(await once(notOwner, 'rejected')).toMatchObject({ code: 'notYourTurn' });
    S.a!.emit('changeSetting', { key: 'teamSwap', value: { a: P.a, b: P.a } });
    expect(await once(S.a!, 'rejected')).toMatchObject({ code: 'invalidPayload' });
    // swap the owner with a player of the other team so the assignment differs from any automatic placement
    S.a!.emit('changeSetting', { key: 'teamSwap', value: { a: P.a, b: opposite } });
    S.a!.emit('changeSetting', { key: 'target', value: 7 });
    setup = (await until(S.a!, (v) => v.game?.setup?.teams?.[1]?.name === 'Synthetic Foxes' && v.game.setup.settings.target === 7 && v.game.setup.teams[1 - ownerTeam].members.includes(P.a) && v.game.setup.teams[ownerTeam].members.includes(opposite))).game.setup;
    expect(setup.teams.map((t: { members: string[] }) => t.members.length).sort()).toEqual([2, 2]);
    S.a!.emit('changeSetting', { key: 'teamShuffle', value: true });
    setup = (await until(S.a!, (v) => v.game?.setup?.justChanged === 'teamShuffle')).game.setup;
    expect(setup.teams.map((t: { members: string[] }) => t.members.length).sort()).toEqual([2, 2]);
    expect(setup.teams[1].name).toBe('Synthetic Foxes'); // Shuffle keeps the names
    const snapshot = JSON.stringify({ teams: setup.teams, settings: setup.settings });

    await closeAndWait(S.a!);
    const otherView = await until(S.b!, (v) => v.game?.canTakeOverSetup === true);
    expect(otherView.game.setup.owner).toBe(P.a);
    // a temporary drop-out keeps the owner in their team (only leaving tonight removes a player)
    expect(JSON.stringify(otherView.game.setup.teams)).toBe(JSON.stringify(setup.teams));

    const back = await connectPhone(T.a!);
    expect(back.id).toEqual({ status: 'active', playerId: P.a }); // no take-over, no lobby detour
    const restored = (await until(back.s, (v) => v.screen === 'setup' && v.game?.isSetupOwner === true)).game.setup;
    expect(restored.owner).toBe(P.a);
    expect(JSON.stringify({ teams: restored.teams, settings: restored.settings })).toBe(snapshot);
    expect((await until(S.b!, (v) => v.game?.canTakeOverSetup === false)).game.setup.owner).toBe(P.a);
    S.a = back.s;
    S.a.emit('backFromSetup', {});
    await until(host, (v) => v.screen === 'menu');
  });

  it('a take-over request is reachable on the laptop while a setup is open (pending list does not depend on the screen)', async () => {
    S.b!.emit('pickGame', { game: 'wavelength' });
    await until(host, (v) => v.screen === 'setup');
    const asker = await connectPhone(tok());
    asker.s.emit('confirmTakeover', { playerId: P.c });
    const req = await once<{ requestId: string }>(asker.s, 'claimPending');
    await hostPending((p) => p.some((r) => r.requestId === req.requestId && r.action === 'takeover'));
    host.emit('rejectPlayer', { requestId: req.requestId });
    expect(await once(asker.s, 'claimRejected')).toEqual({ requestId: req.requestId });
    expect(views.get(host)!.at(-1)!.screen).toBe('setup'); // the setup was never interrupted
    asker.s.close();
    S.b!.emit('backFromSetup', {});
    await until(host, (v) => v.screen === 'menu');
  });

  it('a token from an earlier (ended) night is quietly a new device: anonymous, first claim needs the laptop', async () => {
    host.emit('endNight', {});
    await until(host, () => true);
    for (let i = 0; i < 100 && (await conn.db!.collection('nights').countDocuments({ status: 'open' })) > 0; i++) await sleep(30);
    host.emit('openNight', { isTest: true });
    await hostPending(() => true);
    for (let i = 0; i < 100 && (await conn.db!.collection('nights').countDocuments({ status: 'open' })) === 0; i++) await sleep(30);
    const old = await connectPhone(T.a!);
    expect(old.id).toEqual({ status: 'anonymous' });
    const errors = arrives(old.s, 'rejected');
    old.s.emit('claimPlayer', { playerId: P.a });
    expect(await once(old.s, 'claimPending')).toMatchObject({ reason: 'firstClaim' });
    expect(await errors).toBe(false);
  });
});
