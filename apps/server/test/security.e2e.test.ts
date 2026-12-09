import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hashPassphrase } from '../src/modules/auth/passphrase';
import { createLiveGame, buildViews, seededRng } from '../src/modules/engine';
import { SessionService } from '../src/modules/night/session.service';
import { CorsIoAdapter } from '../src/modules/realtime/cors-io.adapter';
import { HostGateway } from '../src/modules/realtime/host.gateway';
import { ViewService } from '../src/modules/realtime/view.service';
import { sampleGame } from './engine/sample-game';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';

/**
 * Authentication + Socket.IO security, end to end (real app, real sockets, isolated
 * board_batikh_test_* database, SYNTHETIC players and a synthetic passphrase).
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-123';

describe.skipIf(!mongoUp)('authentication & socket security (e2e)', () => {
  let app: INestApplication;
  let base: string;
  let conn: Connection;
  const db = allocateTestDbName();
  const P: Record<string, string> = {};
  const open: Socket[] = [];
  let cookie = '';
  let csrf = '';

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers }, body: JSON.stringify(body) });
  const once = <T = unknown>(s: Socket, event: string, ms = 3000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
      s.once(event, (data: T) => {
        clearTimeout(timer);
        resolve(data);
      });
    });
  const connectError = (s: Socket) => once<Error>(s, 'connect_error');
  const phone = (token: string, origin = ORIGIN) => {
    const s = io(`${base}/play`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin }, auth: { token }, reconnection: false, forceNew: true });
    open.push(s);
    return s;
  };
  const laptop = (cookieHeader = cookie) => {
    const s = io(`${base}/host`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN, cookie: cookieHeader }, reconnection: false, forceNew: true });
    open.push(s);
    return s;
  };
  /** Connects a phone and waits for its first identity. */
  const connectPhone = async (token: string) => {
    const s = phone(token);
    const id = await once<{ status: string; playerId?: string }>(s, 'identity');
    return { s, id };
  };
  const tok = () => SessionService.newToken();

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_SERVER_URI;
    process.env.MONGODB_TEST_DB = db;
    process.env.NODE_ENV = 'test';
    process.env.WEB_ORIGINS = ORIGIN;
    process.env.NIGHT_MODE = 'laptop';
    process.env.HOST_PASSPHRASE_HASH = await hashPassphrase(PASS);
    process.env.SOCKET_RATE_LIMIT = '25';
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useWebSocketAdapter(new CorsIoAdapter(app, [ORIGIN]));
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    conn = app.get<Connection>(getConnectionToken());
    for (const k of ['a', 'b', 'c', 'admin']) {
      const doc = await conn.db!.collection('players').insertOne({ names: { en: `Synthetic ${k}`, ar: null, hy: null }, color: '#101010', pronoun: 'she', active: true, isAdmin: k === 'admin', createdAt: new Date(), updatedAt: new Date() });
      P[k] = String(doc.insertedId);
    }
  }, APP_WARMUP_TIMEOUT_MS);

  afterAll(async () => {
    for (const s of open) s.close();
    await app?.close();
    await dropTestDatabase(db);
    delete process.env.HOST_PASSPHRASE_HASH;
    delete process.env.SOCKET_RATE_LIMIT;
  });

  it('host sign-in: origin + passphrase required; HttpOnly SameSite=Strict cookie; /admin needs the host session', async () => {
    expect((await fetch(`${base}/admin/status`)).status).toBe(401);
    expect((await post('/auth/host/login', { passphrase: PASS }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post('/auth/host/login', { passphrase: 'wrong-passphrase-0000' })).status).toBe(401);
    const res = await post('/auth/host/login', { passphrase: PASS });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/bb_host=[A-Za-z0-9_-]{40,}/);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    expect(setCookie).not.toMatch(/Secure/); // laptop mode over http://localhost (Secure in cloud mode)
    cookie = setCookie.split(';')[0]!;
    csrf = ((await res.json()) as { csrfToken: string }).csrfToken;
    expect(JSON.stringify(await (await fetch(`${base}/auth/host/session`, { headers: { cookie } })).json())).not.toContain(PASS);
    expect((await fetch(`${base}/admin/status`, { headers: { cookie } })).status).toBe(200);
    // CSRF: state-changing requests need the right Origin AND token.
    expect((await post('/auth/host/logout', {}, { cookie })).status).toBe(403);
    expect((await post('/auth/host/logout', {}, { cookie, 'x-csrf-token': csrf, origin: 'http://evil.example' })).status).toBe(403);
    // A player's device token is never a host credential.
    expect((await fetch(`${base}/admin/status`, { headers: { cookie: `bb_host=${tok()}` } })).status).toBe(401);
  });

  it('sockets: wrong/missing origin refused; /play needs a device token; /host needs the host session', async () => {
    expect((await connectError(phone(tok(), 'http://evil.example'))).message).toBeTruthy();
    const noOrigin = io(`${base}/play`, { path: '/socket.io', transports: ['websocket'], auth: { token: tok() }, reconnection: false, forceNew: true });
    open.push(noOrigin);
    expect((await connectError(noOrigin)).message).toBeTruthy();
    const noToken = io(`${base}/play`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN }, reconnection: false, forceNew: true });
    open.push(noToken);
    expect((await connectError(noToken)).message).toMatch(/unauthorized/);
    expect((await connectError(laptop(''))).message).toMatch(/unauthorized/);
    expect((await connectError(laptop(`bb_host=${tok()}`))).message).toMatch(/unauthorized/); // player token as host cookie
    const host = laptop();
    await once(host, 'connect');
    host.emit('hostHello', {});
    expect(await once(host, 'hostView')).toEqual({ night: null, pending: [], joinUrl: null, adminName: 'Synthetic admin' });
  });

  let host: Socket;
  const T: Record<string, string> = {};
  const S: Record<string, Socket> = {};

  it('first claims need the laptop: pending → approved once; forged/replayed/concurrent approvals refused', async () => {
    host = laptop();
    await once(host, 'connect');
    host.emit('openNight', { isTest: true });
    await once(host, 'hostView');
    T.a = tok();
    const a = await connectPhone(T.a);
    S.a = a.s;
    expect(a.id).toEqual({ status: 'anonymous' });
    a.s.emit('claimPlayer', { playerId: P.a });
    const pending = await once<{ requestId: string; reason: string }>(a.s, 'claimPending');
    expect(pending.reason).toBe('firstClaim');
    const view = await once<{ pending: { requestId: string; action: string }[] }>(host, 'hostView');
    expect(view.pending).toEqual([expect.objectContaining({ requestId: pending.requestId, action: 'claimProfile' })]);

    // Another phone can't approve a first claim; a forged id is refused.
    const intruder = await connectPhone(tok());
    intruder.s.emit('approveTakeover', { requestId: pending.requestId });
    expect(await once(intruder.s, 'rejected')).toMatchObject({ code: 'notAllowed' });
    host.emit('approvePlayer', { requestId: 'forged-request-id-0000' });
    expect(await once(host, 'rejected')).toMatchObject({ code: 'notAllowed' });

    host.emit('approvePlayer', { requestId: pending.requestId });
    expect(await once(a.s, 'identity')).toEqual({ status: 'active', playerId: P.a });
    host.emit('approvePlayer', { requestId: pending.requestId }); // replay
    expect(await once(host, 'rejected')).toMatchObject({ code: 'notAllowed' });

    // Concurrent approvals of one request: exactly one succeeds.
    T.b = tok();
    const b = await connectPhone(T.b);
    S.b = b.s;
    b.s.emit('claimPlayer', { playerId: P.b });
    const pb = await once<{ requestId: string }>(b.s, 'claimPending');
    const rejections: unknown[] = [];
    host.on('rejected', (r) => rejections.push(r));
    host.emit('approvePlayer', { requestId: pb.requestId });
    host.emit('approvePlayer', { requestId: pb.requestId });
    expect(await once(b.s, 'identity')).toEqual({ status: 'active', playerId: P.b });
    await new Promise((r) => setTimeout(r, 300));
    host.off('rejected');
    expect(rejections).toHaveLength(1);
  });

  it('take-over: request alone gives nothing; only the current phone (or the laptop) approves; old device replaced', async () => {
    T.a2 = tok();
    const a2 = await connectPhone(T.a2);
    a2.s.emit('claimPlayer', { playerId: P.a });
    await once(a2.s, 'takeoverRequired');
    a2.s.emit('submit', { x: 1 });
    expect(await once(a2.s, 'rejected')).toMatchObject({ code: 'notAllowed' }); // no access to A's game
    a2.s.emit('confirmTakeover', { playerId: P.a });
    const req = await once<{ requestId: string }>(S.a!, 'takeoverRequest');
    a2.s.emit('approveTakeover', { requestId: req.requestId }); // requester can't approve itself
    expect(await once(a2.s, 'rejected')).toMatchObject({ code: 'notAllowed' });
    S.b!.emit('approveTakeover', { requestId: req.requestId }); // another player can't either
    expect(await once(S.b!, 'rejected')).toMatchObject({ code: 'notAllowed' });
    const replaced = once(S.a!, 'replaced');
    const disconnected = once(S.a!, 'disconnect');
    S.a!.emit('approveTakeover', { requestId: req.requestId });
    expect(await once(a2.s, 'identity')).toEqual({ status: 'active', playerId: P.a });
    await replaced;
    await disconnected;
    expect((await connectPhone(T.a!)).id).toEqual({ status: 'anonymous' }); // old token invalid

    // Old phone unavailable → the laptop approves.
    T.a3 = tok();
    const a3 = await connectPhone(T.a3);
    a3.s.emit('confirmTakeover', { playerId: P.a });
    const p = await once<{ requestId: string }>(a3.s, 'claimPending');
    const gone = once(a2.s, 'replaced');
    host.emit('approvePlayer', { requestId: p.requestId });
    expect(await once(a3.s, 'identity')).toEqual({ status: 'active', playerId: P.a });
    await gone;
    S.a = a3.s;
    T.a = T.a3;
  });

  it('voluntary leave: return-only credential (no gameplay); same-device return; other device needs a transfer', async () => {
    S.b!.emit('leaveNight', {});
    expect(await once(S.b!, 'identity')).toEqual({ status: 'returnOnly', playerId: P.b });
    S.b!.emit('submit', { x: 1 });
    expect(await once(S.b!, 'rejected')).toMatchObject({ code: 'notAllowed' });
    S.b!.emit('claimPlayer', { playerId: P.b });
    expect(await once(S.b!, 'identity')).toEqual({ status: 'active', playerId: P.b });

    S.b!.emit('leaveNight', {});
    await once(S.b!, 'identity');
    const b2 = await connectPhone(tok());
    b2.s.emit('claimPlayer', { playerId: P.b });
    await once(b2.s, 'transferRequired');
    b2.s.emit('confirmTakeover', { playerId: P.b });
    const req = await once<{ requestId: string }>(S.b!, 'takeoverRequest');
    const replaced = once(S.b!, 'replaced');
    S.b!.emit('approveTakeover', { requestId: req.requestId });
    expect(await once(b2.s, 'identity')).toEqual({ status: 'active', playerId: P.b });
    await replaced;
    expect((await connectPhone(T.b!)).id).toEqual({ status: 'anonymous' }); // the original credential no longer works
    S.b = b2.s;
  });

  it('kick from tonight: removed + disconnected; credential revoked; returning needs the laptop', async () => {
    const c = await connectPhone(tok());
    c.s.emit('claimPlayer', { playerId: P.c });
    host.emit('approvePlayer', { requestId: (await once<{ requestId: string }>(c.s, 'claimPending')).requestId });
    await once(c.s, 'identity');
    const removed = once(c.s, 'removed');
    host.emit('kick', { playerId: P.c, scope: 'tonight' });
    expect(await removed).toEqual({ reason: 'kicked' });
    const back = await connectPhone(tok());
    back.s.emit('claimPlayer', { playerId: P.c });
    expect(await once(back.s, 'claimPending')).toMatchObject({ reason: 'kickedTonight' });
  });

  it('no role escalation: host commands from phones are refused (incl. the admin player); payloads validated; rate limits', async () => {
    const adm = await connectPhone(tok());
    adm.s.emit('claimPlayer', { playerId: P.admin });
    host.emit('approvePlayer', { requestId: (await once<{ requestId: string }>(adm.s, 'claimPending')).requestId });
    expect(await once(adm.s, 'identity')).toEqual({ status: 'active', playerId: P.admin });
    for (const ev of ['kick', 'endNight', 'approvePlayer', 'openNight', 'nightSettings']) {
      adm.s.emit(ev, { playerId: P.a, scope: 'tonight', isTest: false });
      expect(await once(adm.s, 'rejected')).toMatchObject({ code: 'notAllowed', event: ev });
    }
    const night = await conn.db!.collection('nights').findOne({ status: 'open' });
    expect(night!.departed.map(String)).not.toContain(P.a);

    adm.s.emit('claimPlayer', { playerId: 'not-an-id' });
    expect(await once(adm.s, 'rejected')).toMatchObject({ code: 'invalidPayload' });
    adm.s.emit('claimPlayer', { playerId: P.a, extra: true });
    expect(await once(adm.s, 'rejected')).toMatchObject({ code: 'invalidPayload' });
    host.emit('kick', { playerId: P.a, scope: 'everything' });
    expect(await once(host, 'rejected')).toMatchObject({ code: 'invalidPayload' });

    const flood = await connectPhone(tok());
    const codes: string[] = [];
    flood.s.on('rejected', (r: { code: string }) => codes.push(r.code));
    for (let i = 0; i < 40; i += 1) flood.s.emit('draft', { i });
    await new Promise((r) => setTimeout(r, 800));
    expect(codes).toContain('rateLimited');
  });

  it('views: projector gets only public data; each player only their own secret; others and return-only devices get nothing', async () => {
    const players = [P.a!, P.b!];
    const live = createLiveGame(sampleGame, { players, joinOrder: players, starter: P.a ?? null, settings: {} }, { now: Date.now(), rng: seededRng(1) });
    const views = buildViews(sampleGame, live, { now: Date.now(), players: players.map((id, i) => ({ id, name: `Synthetic ${i}`, color: '#101010', photoUrl: null, joinNumber: i + 1, connected: true })) });
    const got: Record<string, string[]> = { host: [], a: [], b: [], other: [] };
    const other = await connectPhone(tok()); // anonymous device
    host.on('view', (v) => got.host!.push(JSON.stringify(v)));
    S.a!.on('view', (v) => got.a!.push(JSON.stringify(v)));
    S.b!.on('view', (v) => got.b!.push(JSON.stringify(v)));
    other.s.on('view', (v) => got.other!.push(JSON.stringify(v)));
    await app.get(ViewService).publish(views);
    await new Promise((r) => setTimeout(r, 500));
    // The laptop also receives the lobby view the gameplay bridge publishes; the game view is among them.
    expect(got.host!.some((v) => v.includes('"engine"'))).toBe(true);
    expect(got.host!.join()).not.toMatch(/SECRET-|SERVER-ONLY/);
    expect(got.a!.join()).toContain(`SECRET-${P.a}`);
    expect(got.a!.join()).not.toContain(`SECRET-${P.b}`);
    expect(got.b!.join()).toContain(`SECRET-${P.b}`);
    expect(got.b!.join()).not.toContain(`SECRET-${P.a}`);
    expect(`${got.a!.join()}${got.b!.join()}`).not.toContain('SERVER-ONLY');
    // An anonymous device only ever gets the PUBLIC join list (avatars to pick from) — never a game view.
    expect(got.other!.every((v) => v.includes('"join"') && !v.includes('"engine"'))).toBe(true);
    expect(got.other!.join()).not.toMatch(/SECRET-|SERVER-ONLY/);
  });

  it('logout cuts the laptop socket off at once; sessions revoked outside the gateway get no private view', async () => {
    // A second laptop session signs out → its socket is disconnected without sending any command.
    const res = await post('/auth/host/login', { passphrase: PASS });
    const cookie2 = res.headers.get('set-cookie')!.split(';')[0]!;
    const csrf2 = ((await res.json()) as { csrfToken: string }).csrfToken;
    const host2 = laptop(cookie2);
    await once(host2, 'connect');
    const cut = once(host2, 'removed');
    const gone = once(host2, 'disconnect');
    expect((await post('/auth/host/logout', {}, { cookie: cookie2, 'x-csrf-token': csrf2 })).status).toBe(200);
    expect(await cut).toEqual({ reason: 'signedOut' });
    await gone;
    const hostViews: unknown[] = [];
    host2.on('hostView', (v) => hostViews.push(v));
    const stillThere = once(host, 'hostView');
    await app.get(HostGateway).broadcastHostView();
    await stillThere; // the signed-in laptop still gets it
    expect(hostViews).toHaveLength(0);

    // Revoked directly in the services (not through the gateway): no private view any more.
    const nightId = String((await conn.db!.collection('nights').findOne({ status: 'open' }))!._id);
    await app.get(SessionService).revoke(nightId, P.a!);
    const got: string[] = [];
    S.a!.on('view', (v) => got.push(JSON.stringify(v)));
    const players = [P.a!];
    const live = createLiveGame(sampleGame, { players, joinOrder: players, starter: P.a ?? null, settings: {} }, { now: Date.now(), rng: seededRng(2) });
    await app.get(ViewService).publish(buildViews(sampleGame, live, { now: Date.now(), players: [{ id: P.a!, name: 'Synthetic', color: '#101010', photoUrl: null, joinNumber: 1, connected: true }] }));
    await new Promise((r) => setTimeout(r, 300));
    expect(got).toHaveLength(0);
  });

  it('End night: every phone removed; tokens no longer valid; host session expiry/logout signs the laptop out', async () => {
    const removed = once(S.b!, 'removed');
    host.emit('endNight', {});
    expect(await removed).toMatchObject({ reason: 'nightEnded' }); // + this player's own end-of-night summary (Milestone 3)
    expect((await connectPhone(T.b!)).id).toEqual({ status: 'anonymous' });
    expect(await conn.db!.collection('devicesessions').countDocuments()).toBe(0);
    expect(await conn.db!.collection('nights').countDocuments()).toBe(0); // it was a test night

    const signedOut = once(host, 'removed'); // logout cuts the socket off immediately
    expect((await post('/auth/host/logout', {}, { cookie, 'x-csrf-token': csrf })).status).toBe(200);
    expect(await signedOut).toEqual({ reason: 'signedOut' });
    expect((await fetch(`${base}/admin/status`, { headers: { cookie } })).status).toBe(401);
    expect((await connectError(laptop())).message).toMatch(/unauthorized/);
  });
});
