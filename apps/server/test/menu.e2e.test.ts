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
 * Menu & management over real sockets (Milestone 2, 2026-12-08): shared menu, games not built yet,
 * scoreboard data (ranks, stickers, no-wins, all-time excludes test nights), rename (lobby only,
 * identity kept), connection check (laptop only). SYNTHETIC data, isolated database.
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-123';
type View = { screen: string; game?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!mongoUp)('menu & management (e2e)', () => {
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
    s.on('probe', (_d: unknown, ack?: () => void) => ack?.()); // like the real phone app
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
    for (const [k, active] of [['a', true], ['b', true], ['c', true]] as const) {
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

  async function join(k: string) {
    const p = phone();
    await until(p.s, (v) => v.game?.join?.nightOpen === true);
    p.s.emit('claimPlayer', { playerId: P[k] });
    const req = await once<{ requestId: string }>(p.s, 'claimPending');
    host.emit('approvePlayer', { requestId: req.requestId });
    await once(p.s, 'identity');
    return p;
  }

  it('shared menu, not-yet-built games, scoreboard rows, rename, connection check', async () => {
    host.emit('hostHello', {});
    await once(host, 'hostView');
    host.emit('openNight', { isTest: true });
    await once(host, 'hostView');
    const nightId = String((await conn.db!.collection('nights').findOne({ status: 'open' }))!._id);
    // a recorded result tonight (synthetic): b won CAH twice, c won Herd once
    for (const [key, displayName] of [['cah', 'Synthetic CAH'], ['herd', 'Synthetic Herd']]) await conn.db!.collection('games').updateOne({ key }, { $setOnInsert: { key, displayName, sticker: null, stickerChangedAt: null, createdAt: new Date(), updatedAt: new Date() } }, { upsert: true });
    const games = await conn.db!.collection('games').find({}).toArray();
    const gid = (k: string) => games.find((g) => g.key === k)?._id;
    const pa = await join('a');
    const pb = await join('b');
    await join('c');
    {
      await conn.db!.collection('nights').updateOne({ _id: new mongoose.Types.ObjectId(nightId) }, { $set: { gamesPlayed: [
        { game: gid('cah'), gameKey: 'cah', winners: [new mongoose.Types.ObjectId(P.b)], cancelled: false, teamName: null, endedAt: new Date(), resultId: 'r1' },
        { game: gid('cah'), gameKey: 'cah', winners: [new mongoose.Types.ObjectId(P.b)], cancelled: false, teamName: null, endedAt: new Date(), resultId: 'r2' },
        { game: gid('herd'), gameKey: 'herd', winners: [new mongoose.Types.ObjectId(P.c)], cancelled: false, teamName: null, endedAt: new Date(), resultId: 'r3' },
      ] } });
    }
    // shared menu: one phone opens it → every phone's view says so
    pa.s.emit('openMenu', {});
    await until(pb.s, (v) => v.game?.lobby?.menuOpen === true);
    // all eight games are built (2026-12-13): an unknown game key → refused, nothing opens
    const refused = once<{ code: string; message?: string }>(pa.s, 'rejected');
    pa.s.emit('pickGame', { game: 'no-such-game' });
    expect(await refused).toMatchObject({ code: 'invalidPayload' }); // not a game key → refused by the payload schema
    // scoreboard: tonight ranks + stickers + no wins
    pa.s.emit('showScoreboard', { tab: 'tonight' });
    const sb = (await until(pb.s, (v) => v.game?.scoreboard?.tab === 'tonight')).game.scoreboard;
    {
      expect(sb.gamesTonight).toBe(3);
      expect(sb.rows.map((r: { playerId: string; rank: number; wins: number }) => [r.playerId, r.rank, r.wins])).toEqual([[P.b, 1, 2], [P.c, 2, 1]]);
      expect(sb.rows[0].stickers).toEqual([{ gameKey: 'cah', count: 2 }]);
      expect(sb.noWins.map((n: { playerId: string }) => n.playerId)).toEqual([P.a]);
    }
    // all-time: test nights never count
    pb.s.emit('showScoreboard', { tab: 'allTime' });
    const all = (await until(pa.s, (v) => v.game?.scoreboard?.tab === 'allTime')).game.scoreboard;
    expect(all.rows).toEqual([]);
    expect(all.nights).toBe(0);
    pb.s.emit('hideScoreboard', {});
    await until(pa.s, (v) => v.game?.scoreboard === null);
    // rename: own names only, identity unchanged, everyone sees the new English name
    const before = await conn.db!.collection('players').findOne({ _id: new mongoose.Types.ObjectId(P.a) });
    pa.s.emit('rename', { en: '  Synthetic Renamed ', ar: 'اسم', hy: '' });
    const renamed = await until(pb.s, (v) => (v as { players?: { id: string; name: string }[] }).players?.some((p) => p.id === P.a && p.name === 'Synthetic Renamed') ?? false);
    expect(renamed).toBeTruthy();
    const after = await conn.db!.collection('players').findOne({ _id: new mongoose.Types.ObjectId(P.a) });
    expect(after!.names).toEqual({ en: 'Synthetic Renamed', ar: 'اسم', hy: null });
    expect({ color: after!.color, photo: String(after!.photo), isAdmin: after!.isAdmin }).toEqual({ color: before!.color, photo: String(before!.photo), isAdmin: before!.isAdmin });
    const bad = once<{ code: string }>(pa.s, 'rejected');
    pa.s.emit('rename', { en: '   ' });
    expect((await bad).code).toBe('invalidPayload');
    // connection check: laptop gets a delay for each joined phone; a phone can't ask for it
    host.emit('connectionCheck', {});
    const report = await once<{ rows: { playerId: string; delayMs: number | null }[] }>(host, 'connectionReport');
    expect(report.rows.map((r) => r.playerId).sort()).toEqual([P.a, P.b, P.c].sort());
    expect(report.rows.every((r) => typeof r.delayMs === 'number')).toBe(true);
    const denied = once<{ code: string }>(pa.s, 'rejected');
    pa.s.emit('connectionCheck', {});
    expect((await denied).code).toBe('notAllowed');
  });
});
