import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import sharp from 'sharp';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hashPassphrase } from '../src/modules/auth/passphrase';
import { SessionService } from '../src/modules/night/session.service';
import { processImage } from '../src/modules/photos/image-processing';
import { CorsIoAdapter } from '../src/modules/realtime/cors-io.adapter';
import { GAME_MODULES } from '../src/modules/gameplay/gameplay.module';
import { syntheticTestGame } from '../src/modules/gameplay/synthetic-test-game';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';

/**
 * Shared controls + night ending over real sockets (Milestone 3, 2026-12-09) with the SYNTHETIC
 * shared-controls test game: pause (settings open) → phone resume, score edit → winner, back to menu,
 * End night → projector summary + each phone's own personal summary, ending is not repeatable, a test
 * night keeps nothing. SYNTHETIC data, isolated database.
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-123';
type View = { screen: string; game?: any; overlay?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!mongoUp)('shared controls + night ending (e2e)', () => {
  const db = allocateTestDbName();
  let app: INestApplication;
  let base = '';
  let conn: Connection;
  let host: Socket;
  const open: Socket[] = [];
  const views = new Map<Socket, View[]>();
  const P: Record<string, string> = {};
  let lastHostView: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
  async function until2<T>(get: () => T | null | undefined, ms = 8000): Promise<T> {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const v = get();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('timeout');
  }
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
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(GAME_MODULES).useValue([syntheticTestGame]).compile();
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
    host.on('hostView', (v: unknown) => (lastHostView = v));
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

  it('pause → resume, score edit → winner, back to menu, End night summary + personal summaries; test night keeps nothing', async () => {
    host.emit('hostHello', {});
    await once(host, 'hostView');
    await conn.db!.collection('games').updateOne({ key: 'hues' }, { $setOnInsert: { key: 'hues', displayName: 'Synthetic test game', sticker: null, stickerChangedAt: null, createdAt: new Date(), updatedAt: new Date() } }, { upsert: true });
    host.emit('openNight', { isTest: true });
    await once(host, 'hostView');
    const pa = await join('a');
    const pb = await join('b');
    const pc = await join('c');
    pa.s.emit('openMenu', {});
    await until(pb.s, (v) => v.game?.lobby?.menuOpen === true && (v.game.lobby.testGames ?? []).includes('hues'));
    pa.s.emit('pickGame', { game: 'hues' });
    await until(pa.s, (v) => v.screen === 'setup');
    pa.s.emit('start', {});
    const g = await until(pb.s, (v) => v.screen === 'game');
    expect(g.game.test).toBe(true);
    // the laptop sees live scores; phones never get the host-only block
    const hostViews: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    host.on('view', (v: unknown) => hostViews.push(v));
    host.emit('pause', { reason: 'settingsOpen' });
    await until(pc.s, (v) => v.overlay?.kind === 'paused' && v.game?.engine?.canResume === true);
    expect(JSON.stringify(views.get(pc.s)!.at(-1))).not.toContain('hostGame');
    pc.s.emit('resume', {});
    await until(pa.s, (v) => v.overlay?.kind === 'none');
    // ⚙️ score edit reaching the target ends the game right away
    host.emit('editScore', { scoreKey: P.b, delta: 3 });
    const won = await until(pa.s, (v) => v.screen === 'winner');
    expect(won.game.engine.finished.winners).toEqual([P.b]);
    const hv = hostViews.at(-1);
    expect(hv.game.hostGame.scores.find((r: { scoreKey: string }) => r.scoreKey === P.b).score).toBe(3);
    pa.s.emit('backToMenu', {});
    await until(pc.s, (v) => v.screen === 'menu');
    // End night: summary for the laptop, each phone gets only its own personal summary
    const ra = once<{ reason: string; summary?: any }>(pa.s, 'removed'); // eslint-disable-line @typescript-eslint/no-explicit-any
    const rb = once<{ reason: string; summary?: any }>(pb.s, 'removed'); // eslint-disable-line @typescript-eslint/no-explicit-any
    host.emit('endNight', {});
    const sv = await until2(() => lastHostView?.summary);
    expect(sv.games.map((x: { gameKey: string; winners: { id: string }[] }) => [x.gameKey, x.winners.map((w) => w.id)])).toEqual([['hues', [P.b]]]);
    expect(sv.champions.map((c: { id: string }) => c.id)).toEqual([P.b]);
    expect(sv.championWins).toBe(1);
    const [a, b] = [await ra, await rb];
    expect(a.reason).toBe('nightEnded');
    expect(a.summary).toMatchObject({ champion: false, wins: 0, stickers: [] });
    expect(b.summary).toMatchObject({ champion: true, wins: 1 });
    expect(b.summary.stickers.map((x: { gameKey: string }) => x.gameKey)).toEqual(['hues']);
    expect(JSON.stringify(a.summary)).not.toContain(P.c); // only its own data
    // not repeatable; a test night keeps nothing permanent
    const again = once<{ code: string }>(host, 'rejected');
    host.emit('endNight', {});
    expect((await again).code).toBe('notAllowed');
    expect(await conn.db!.collection('nights').countDocuments({})).toBe(0);
    // Manual Next only, server-owned step; two presses on the same step advance once (no skipping)
    expect(lastHostView.summary).toMatchObject({ perPage: 6, pages: 1, step: 0 });
    host.emit('summaryNext', { at: 0 });
    host.emit('summaryNext', { at: 0 });
    await until2(() => lastHostView?.summary?.step === 1);
    host.emit('summaryNext', { at: 1 }); // champion step is the last one
    await new Promise((r) => setTimeout(r, 300));
    expect(lastHostView.summary.step).toBe(1);
    // "Back to Start night": a reload no longer replays the show
    host.emit('dismissSummary', {});
    await until2(() => lastHostView && !lastHostView.summary);
    expect(lastHostView.summary).toBeUndefined();
  });
});
