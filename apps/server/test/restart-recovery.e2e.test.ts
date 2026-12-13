import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hashPassphrase } from '../src/modules/auth/passphrase';
import { createLiveGame, seededRng, type LiveGame } from '../src/modules/engine';
import type { GameModule } from '../src/modules/engine/contract';
import { MongoLiveStateStore } from '../src/modules/engine/live-state-store';
import { defaultSettings } from '../src/modules/engine/settings';
import { GAME_MODULES } from '../src/modules/gameplay/gameplay.module';
import { NightService } from '../src/modules/night/night.service';
import { SessionService } from '../src/modules/night/session.service';
import { CorsIoAdapter } from '../src/modules/realtime/cors-io.adapter';
import { sampleGame } from './engine/sample-game';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';

/**
 * P2-5 (2026-12-13): a saved game that can't be restored after a restart (corrupt LiveState, or the
 * game module throws while restoring). The server keeps running, the night stays open, the
 * unrecoverable save is removed, and ONLY the laptop host gets a short dismissible notice (no error
 * text, ids or content) that disappears when a new game starts. A recoverable save still comes back
 * paused with no notice. SYNTHETIC modules and data on an isolated board_batikh_test_* database.
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-123';
const SECRET = 'SECRET-DETAIL-SY-Z999';
/** A synthetic module whose crash restore throws (with text that must never reach any device). */
const throwingGame: GameModule<unknown> = {
  ...(sampleGame as GameModule<unknown>),
  key: 'herd',
  recovered: () => {
    throw new Error(`${SECRET} synthetic card text`);
  },
};

type HostView = { night: { nightId: string } | null; recovery?: { code: string; message: string } };
type View = { screen: string; overlay?: { kind: string; reason?: string }; game?: { engine?: { paused?: { reason: string } | null } } };

describe.skipIf(!mongoUp)('failed crash recovery feedback (e2e)', () => {
  const db = allocateTestDbName();
  let app: INestApplication | null = null;
  let base = '';
  let cookie = '';
  const sockets: Socket[] = [];
  const P: Record<string, string> = {};
  const T: Record<string, string> = {};
  const S: Record<string, Socket> = {};
  const seen = new Map<Socket, unknown[]>();
  let host: Socket;

  async function boot(): Promise<INestApplication> {
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(GAME_MODULES).useValue([sampleGame, throwingGame]).compile();
    const a = moduleRef.createNestApplication({ logger: false });
    a.useWebSocketAdapter(new CorsIoAdapter(a, [ORIGIN]));
    await a.listen(0, '127.0.0.1');
    base = (await a.getUrl()).replace('[::1]', '127.0.0.1');
    return a;
  }
  const conn = () => app!.get<Connection>(getConnectionToken());
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const track = (s: Socket) => {
    sockets.push(s);
    seen.set(s, []);
    s.onAny((_event: string, payload: unknown) => seen.get(s)!.push(payload));
    return s;
  };
  const once = <T = unknown>(s: Socket, event: string, ms = 4000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
      s.once(event, (d: T) => {
        clearTimeout(timer);
        resolve(d);
      });
    });
  const phone = (token: string) => track(io(`${base}/play`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN }, auth: { token }, reconnection: false, forceNew: true }));
  async function signIn(): Promise<void> {
    const login = await fetch(`${base}/auth/host/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ passphrase: PASS }) });
    cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  }
  /** Signs the laptop in again and returns its first host view (laptop sessions don't survive a restart). */
  async function laptop(): Promise<HostView> {
    await signIn();
    host = track(io(`${base}/host`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN, cookie }, reconnection: false, forceNew: true }));
    const first = once<HostView>(host, 'hostView');
    host.emit('hostHello', {});
    return first;
  }
  async function untilView(s: Socket, pred: (v: View) => boolean, ms = 6000): Promise<View> {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const v = [...seen.get(s)!].reverse().find((x) => typeof x === 'object' && x !== null && 'screen' in x) as View | undefined;
      if (v && pred(v)) return v;
      await sleep(20);
    }
    throw new Error('no matching view');
  }
  async function restart(): Promise<void> {
    for (const s of sockets.splice(0)) s.close();
    await app!.close();
    app = await boot();
  }
  async function phonesBack(): Promise<void> {
    for (const k of Object.keys(T)) {
      S[k] = phone(T[k]!);
      expect(await once(S[k]!, 'identity')).toEqual({ status: 'active', playerId: P[k] });
    }
  }
  const nightId = async () => (await app!.get(NightService).unfinishedNight())!._id;
  const liveStates = async () => conn().db!.collection('livestates').countDocuments();
  /** The notice is plain words: no error text, stack, ids, game keys or content. */
  function expectPlainNotice(n: HostView['recovery']): void {
    expect(n).toBeDefined();
    expect(n!.code).toBe('gameDiscarded');
    expect(n!.message).toMatch(/could not be restored/);
    expect(n!.message).toMatch(/pick a new game/);
    expect(n!.message).not.toMatch(/SECRET|SY-|Error|error|stack|\bat \w|[0-9a-f]{24}|herd|unknownGame|undefined|null/);
  }
  /** Nothing about the recovery reaches a phone (views, identity, anything). */
  function expectPhonesClean(): void {
    for (const k of Object.keys(S)) {
      const all = JSON.stringify(seen.get(S[k]!));
      expect(all).not.toMatch(/recovery|could not be restored|SECRET-DETAIL/i);
    }
  }

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_SERVER_URI;
    process.env.MONGODB_TEST_DB = db;
    process.env.NODE_ENV = 'test';
    process.env.WEB_ORIGINS = ORIGIN;
    process.env.NIGHT_MODE = 'laptop';
    process.env.HOST_PASSPHRASE_HASH = await hashPassphrase(PASS);
    process.env.SOCKET_RATE_LIMIT = '200';
    app = await boot();
    for (const k of ['a', 'b', 'c']) {
      P[k] = String((await conn().db!.collection('players').insertOne({ names: { en: `Synthetic ${k}`, ar: null, hy: null }, color: '#303030', pronoun: 'he', active: true, isAdmin: false, createdAt: new Date(), updatedAt: new Date() })).insertedId);
    }
    const first = await laptop();
    expect(first.recovery).toBeUndefined();
    host.emit('openNight', { isTest: false });
    await once(host, 'hostView');
    for (const k of Object.keys(P)) {
      T[k] = SessionService.newToken();
      S[k] = phone(T[k]!);
      await once(S[k]!, 'identity');
      S[k]!.emit('claimPlayer', { playerId: P[k] });
      host.emit('approvePlayer', { requestId: (await once<{ requestId: string }>(S[k]!, 'claimPending')).requestId });
      expect(await once(S[k]!, 'identity')).toMatchObject({ status: 'active', playerId: P[k] });
    }
  }, APP_WARMUP_TIMEOUT_MS);

  afterAll(async () => {
    for (const s of sockets) s.close();
    await app?.close();
    await dropTestDatabase(db);
    delete process.env.HOST_PASSPHRASE_HASH;
    delete process.env.SOCKET_RATE_LIMIT;
  });

  it('corrupt LiveState: server up, save removed, laptop-only notice (dismissible), phones see nothing, night open', async () => {
    const night = await nightId();
    await new MongoLiveStateStore(conn().models.LiveState!, conn().models.Night!, night).save({ gameKey: 'no-such-game', version: 3, updatedAt: Date.now(), timer: { kind: 'none' } } as unknown as LiveGame);
    await restart();

    expect(await liveStates()).toBe(0); // the unrecoverable save no longer blocks the menu
    expect(await conn().db!.collection('nights').countDocuments({ _id: night, status: 'open' })).toBe(1);
    const view = await laptop();
    expect(view.night?.nightId).toBe(String(night));
    expectPlainNotice(view.recovery);
    const projector = await untilView(host, (v) => v.screen === 'lobby' || v.screen === 'menu');
    expect(JSON.stringify(projector)).not.toMatch(/recovery|could not be restored/i); // not in the public projector view either
    await phonesBack();
    await untilView(S.a!, (v) => v.screen === 'lobby' || v.screen === 'menu');
    await sleep(300);
    expectPhonesClean();

    const after = once<HostView>(host, 'hostView');
    host.emit('dismissRecoveryNotice', {});
    expect((await after).recovery).toBeUndefined();
  });

  it('the game module throws while restoring: same notice; a new game starts and the notice disappears', async () => {
    const night = await nightId();
    const players = Object.values(P);
    const saved = createLiveGame(throwingGame, { players, joinOrder: players, starter: players[0]!, settings: defaultSettings(throwingGame.settingsSpec) }, { now: Date.now(), rng: seededRng(3) });
    await new MongoLiveStateStore(conn().models.LiveState!, conn().models.Night!, night).save({ ...saved, version: 5 });
    await restart();

    expect(await liveStates()).toBe(0);
    expectPlainNotice((await laptop()).recovery);
    await phonesBack();
    await untilView(S.a!, (v) => v.screen === 'lobby' || v.screen === 'menu');

    // the night goes on: a new game is picked and started from a phone
    const cleared = new Promise<HostView>((resolve) => host.on('hostView', (v: HostView) => !v.recovery && resolve(v)));
    S.a!.emit('pickGame', { game: sampleGame.key });
    await untilView(S.a!, (v) => v.screen === 'setup');
    S.a!.emit('start', {});
    await untilView(host, (v) => v.screen === 'game');
    expect((await cleared).recovery).toBeUndefined();
    expect(await liveStates()).toBe(1); // the new game is saved normally
    await sleep(300);
    expectPhonesClean();
  });

  it('a recoverable save still comes back paused, with no notice (unchanged)', async () => {
    await restart();
    expect(await liveStates()).toBe(1);
    const view = await laptop();
    expect(view.recovery).toBeUndefined();
    const g = await untilView(host, (v) => v.screen === 'game' && v.overlay?.kind === 'paused');
    expect(g.overlay?.reason).toBe('crashRecovery');
  });
});
