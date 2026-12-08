import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import mongoose, { type Connection } from 'mongoose';
import sharp from 'sharp';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hashPassphrase } from '../src/modules/auth/passphrase';
import { SessionService } from '../src/modules/night/session.service';
import { processImage } from '../src/modules/photos/image-processing';
import { CorsIoAdapter } from '../src/modules/realtime/cors-io.adapter';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';

/**
 * Joining over real sockets (2026-12-08): join list + signed avatar links, hidden-player search,
 * brand-new players (created only on laptop approval), cancelling a waiting request, return-only
 * view, and a cancelled night revoking every joined device. SYNTHETIC data, isolated database.
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-123';
type View = { screen: string; game?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!mongoUp)('joining (e2e)', () => {
  const db = allocateTestDbName();
  let app: INestApplication;
  let base = '';
  let conn: Connection;
  let host: Socket;
  const open: Socket[] = [];
  const views = new Map<Socket, View[]>();
  const P: Record<string, string> = {};
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const once = <T = unknown>(s: Socket, event: string, ms = 4000) =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
      s.once(event, (d: T) => {
        clearTimeout(t);
        resolve(d);
      });
    });
  const phone = (token = SessionService.newToken()) => {
    const s = io(`${base}/play`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN }, auth: { token }, reconnection: false, forceNew: true });
    open.push(s);
    views.set(s, []);
    s.on('view', (v: View) => views.get(s)!.push(v));
    return { s, token };
  };
  async function until(s: Socket, pred: (v: View) => boolean, ms = 6000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const v = views.get(s)!.at(-1);
      if (v && pred(v)) return v;
      await sleep(20);
    }
    throw new Error(`no matching view: ${JSON.stringify(views.get(s)!.at(-1))?.slice(0, 300)}`);
  }
  const hostView = () => once<{ night: { nightId: string } | null; pending: { requestId: string; name: string; isNew: boolean; hidden: boolean; photoUrl: string | null; action: string }[] }>(host, 'hostView');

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
    // synthetic avatar for player "a"
    const png = await sharp({ create: { width: 600, height: 600, channels: 3, background: '#336699' } }).png().toBuffer();
    const avatar = await processImage(png, 'avatar');
    const photo = await conn.db!.collection('photos').insertOne({ kind: 'avatar', data: avatar.data, mime: 'image/webp', width: avatar.width, height: avatar.height, size: avatar.size, sha256: avatar.sha256, hasAlpha: avatar.hasAlpha, createdAt: new Date(), updatedAt: new Date() });
    for (const [k, active] of [['a', true], ['b', true], ['hiddenone', false]] as const) {
      const doc = await conn.db!.collection('players').insertOne({ names: { en: `Synthetic ${k}`, ar: null, hy: null }, color: '#303030', pronoun: 'he', active, isAdmin: false, photo: k === 'a' ? photo.insertedId : null, createdAt: new Date(), updatedAt: new Date() });
      P[k] = String(doc.insertedId);
    }
    const login = await fetch(`${base}/auth/host/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ passphrase: PASS }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    host = io(`${base}/host`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN, cookie }, reconnection: false, forceNew: true });
    open.push(host);
    await once(host, 'connect');
  }, APP_WARMUP_TIMEOUT_MS);

  afterAll(async () => {
    for (const s of open) s.close();
    await app?.close();
    await dropTestDatabase(db);
    delete process.env.HOST_PASSPHRASE_HASH;
    delete process.env.SOCKET_RATE_LIMIT;
  });

  it('join list: no night → "not open"; open night → active roster with signed avatar links; forged links refused', async () => {
    const early = phone();
    expect((await until(early.s, (v) => v.game?.join !== undefined)).game.join).toEqual({ nightOpen: false });
    host.emit('openNight', { isTest: true });
    await hostView();
    const list = (await until(early.s, (v) => v.game?.join?.nightOpen === true)).game.join;
    expect(list.players.map((p: { id: string }) => p.id).sort()).toEqual([P.a, P.b].sort()); // hidden players aren't listed
    const a = list.players.find((p: { id: string }) => p.id === P.a);
    expect(a.photoUrl).toMatch(/^\/photos\/[0-9a-f]{24}\?e=\d+&s=/);
    const ok = await fetch(`${base}${a.photoUrl}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/webp');
    expect(ok.headers.get('cache-control')).toBe('private, max-age=3600');
    expect((await ok.arrayBuffer()).byteLength).toBeGreaterThan(100);
    const photoId = a.photoUrl.split('/')[2].split('?')[0];
    expect((await fetch(`${base}/photos/${photoId}`)).status).toBe(404); // unsigned
    expect((await fetch(`${base}${a.photoUrl.replace(/s=./, 's=X')}`)).status).toBe(404); // tampered
    expect((await fetch(`${base}/photos/${'0'.repeat(24)}?e=9999999999999&s=x`)).status).toBe(404);
    // LAN (bare IP → page and server are different "sites"): an image request from the app's own page
    // is served with CORP cross-origin; a cross-site request from any other page gets nothing.
    expect(ok.headers.get('cross-origin-resource-policy')).toBe('same-site');
    const fromApp = await fetch(`${base}${a.photoUrl}`, { headers: { referer: `${ORIGIN}/play` } }); // plain-HTTP LAN: no Sec-Fetch-* headers
    expect(fromApp.status).toBe(200);
    expect(fromApp.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect((await fetch(`${base}${a.photoUrl}`, { headers: { referer: 'http://evil.example/page' } })).status).toBe(404);
    expect((await fetch(`${base}${a.photoUrl}`, { headers: { 'sec-fetch-site': 'cross-site', referer: 'http://evil.example/page' } })).status).toBe(404);
    expect((await fetch(`${base}${a.photoUrl}`, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(404);
  });

  it('first claim: laptop sees name + avatar; cancel by the waiting phone withdraws it; approve → active, leaves the join list', async () => {
    const pa = phone();
    await until(pa.s, (v) => v.game?.join?.nightOpen === true);
    pa.s.emit('claimPlayer', { playerId: P.a });
    const pending = await once<{ requestId: string }>(pa.s, 'claimPending');
    let hv = await hostView();
    expect(hv.pending[0]).toMatchObject({ requestId: pending.requestId, name: 'Synthetic a', action: 'claimProfile', hidden: false, isNew: false });
    expect(hv.pending[0]!.photoUrl).toMatch(/^\/photos\//);
    pa.s.emit('cancelClaim', { requestId: pending.requestId });
    hv = await hostView();
    expect(hv.pending).toEqual([]);
    pa.s.emit('claimPlayer', { playerId: P.a });
    const again = await once<{ requestId: string }>(pa.s, 'claimPending');
    await hostView();
    host.emit('approvePlayer', { requestId: again.requestId });
    expect(await once(pa.s, 'identity')).toMatchObject({ status: 'active', playerId: P.a });
    await until(pa.s, (v) => v.screen === 'menu');
    // a second phone sees "a" as already on another phone
    const other = phone();
    const list = (await until(other.s, (v) => v.game?.join?.nightOpen === true && v.game.join.players.some((p: { id: string; onAnotherPhone: boolean }) => p.id === P.a && p.onAnotherPhone))).game.join;
    expect(list.players.find((p: { id: string }) => p.id === P.a)).toMatchObject({ inTonight: true, onAnotherPhone: true });
    // take over: the laptop lists the request too; once the old phone allows it, the laptop drops it
    other.s.emit('claimPlayer', { playerId: P.a });
    await once(other.s, 'takeoverRequired');
    const listed = hostView();
    other.s.emit('confirmTakeover', { playerId: P.a });
    const req = await once<{ requestId: string }>(pa.s, 'takeoverRequest');
    expect((await listed).pending.map((r) => r.requestId)).toContain(req.requestId);
    let lastPending = null as unknown[] | null;
    host.on('hostView', (v: { pending: unknown[] }) => (lastPending = v.pending));
    pa.s.emit('approveTakeover', { requestId: req.requestId });
    expect(await once(other.s, 'identity')).toMatchObject({ status: 'active', playerId: P.a });
    for (let i = 0; i < 100 && (lastPending === null || lastPending.length > 0); i++) await sleep(20);
    expect(lastPending).toEqual([]); // without a fresh host view the laptop would keep the stale request
    host.off('hostView');
  });

  it('not on the list: hidden search, brand-new player created only on approval; rejection creates nothing', async () => {
    const x = phone();
    await until(x.s, (v) => v.game?.join?.nightOpen === true);
    x.s.emit('searchHidden', { name: 'hidden' });
    const found = await once<{ results: { id: string; name: string; nightsPlayed: number }[] }>(x.s, 'hiddenResults');
    expect(found.results).toEqual([expect.objectContaining({ id: P.hiddenone, name: 'Synthetic hiddenone', nightsPlayed: 0 })]);
    x.s.emit('searchHidden', { name: '.*' });
    expect((await once<{ results: unknown[] }>(x.s, 'hiddenResults')).results).toEqual([]); // literal match, not a pattern

    const before = await conn.db!.collection('players').countDocuments();
    x.s.emit('newPlayer', { en: 'Synthetic Newcomer', ar: '', pronoun: 'she' });
    const req = await once<{ requestId: string; reason: string }>(x.s, 'claimPending');
    expect(req.reason).toBe('newPlayer');
    const hv = await hostView();
    expect(hv.pending.find((p) => p.requestId === req.requestId)).toMatchObject({ name: 'Synthetic Newcomer', isNew: true, action: 'newPlayer' });
    expect(await conn.db!.collection('players').countDocuments()).toBe(before); // nothing written yet
    host.emit('rejectPlayer', { requestId: req.requestId });
    expect(await once(x.s, 'claimRejected')).toEqual({ requestId: req.requestId });
    expect(await conn.db!.collection('players').countDocuments()).toBe(before);

    x.s.emit('newPlayer', { en: 'Synthetic Newcomer', hy: 'Սինթետիկ', pronoun: 'she' });
    const req2 = await once<{ requestId: string }>(x.s, 'claimPending');
    await hostView();
    host.emit('approvePlayer', { requestId: req2.requestId });
    const id = await once<{ status: string; playerId: string }>(x.s, 'identity');
    expect(id.status).toBe('active');
    const created = await conn.db!.collection('players').findOne({ _id: new mongoose.Types.ObjectId(id.playerId) });
    expect(created).toMatchObject({ names: { en: 'Synthetic Newcomer', ar: null, hy: 'Սինթետիկ' }, pronoun: 'she', active: true, photo: null });
    expect(created!.color).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('return-only device sees the join list with "come back as"; cancelling tonight removes every joined phone and revokes their tokens', async () => {
    const pb = phone();
    await until(pb.s, (v) => v.game?.join?.nightOpen === true);
    pb.s.emit('claimPlayer', { playerId: P.b });
    const r = await once<{ requestId: string }>(pb.s, 'claimPending');
    await hostView();
    host.emit('approvePlayer', { requestId: r.requestId });
    await once(pb.s, 'identity');
    pb.s.emit('leaveNight', {});
    expect(await once(pb.s, 'identity')).toMatchObject({ status: 'returnOnly' });
    expect((await until(pb.s, (v) => v.game?.returnOnly?.id === P.b)).game.returnOnly).toMatchObject({ name: 'Synthetic b', leftTonight: true });

    const joined = [...open].filter((s) => s !== host && s.connected);
    const removed = joined.map((s) => once(s, 'removed').catch(() => 'none'));
    host.emit('cancelNight', {});
    expect((await hostView()).night).toBeNull();
    const reasons = await Promise.all(removed);
    expect(reasons.filter((x) => x !== 'none').length).toBe(joined.length);
    expect(await conn.db!.collection('devicesessions').countDocuments()).toBe(0);
    const back = phone(pb.token);
    expect(await once(back.s, 'identity')).toEqual({ status: 'anonymous' });
  });
});
