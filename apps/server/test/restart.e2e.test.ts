import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hashPassphrase } from '../src/modules/auth/passphrase';
import { createLiveGame, type LiveGame } from '../src/modules/engine/engine';
import { seededRng } from '../src/modules/engine/random';
import { defaultSettings } from '../src/modules/engine/settings';
import { huesGame } from '../src/modules/games/hues/hues';
import { MongoLiveStateStore } from '../src/modules/engine/live-state-store';
import { NightService } from '../src/modules/night/night.service';
import { SessionService } from '../src/modules/night/session.service';
import { CorsIoAdapter } from '../src/modules/realtime/cors-io.adapter';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';

/**
 * Server restart (isolated test database, SYNTHETIC data): valid phone sessions survive and reconnect
 * automatically; the running game's live state is kept for paused recovery; laptop sign-in sessions
 * and pending approvals are in memory, so the laptop must sign in again.
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-123';

describe.skipIf(!mongoUp)('server restart (e2e)', () => {
  const db = allocateTestDbName();
  const sockets: Socket[] = [];
  let app: INestApplication | null = null;
  let base = '';

  async function start(): Promise<INestApplication> {
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const a = moduleRef.createNestApplication({ logger: false });
    a.useWebSocketAdapter(new CorsIoAdapter(a, [ORIGIN]));
    await a.listen(0, '127.0.0.1');
    base = (await a.getUrl()).replace('[::1]', '127.0.0.1');
    return a;
  }
  const once = <T = unknown>(s: Socket, event: string, ms = 3000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
      s.once(event, (d: T) => {
        clearTimeout(timer);
        resolve(d);
      });
    });
  const connect = (ns: '/play' | '/host', opts: { token?: string; cookie?: string }) => {
    const s = io(`${base}${ns}`, { path: '/socket.io', transports: ['websocket'], reconnection: false, forceNew: true, extraHeaders: { origin: ORIGIN, ...(opts.cookie ? { cookie: opts.cookie } : {}) }, ...(opts.token ? { auth: { token: opts.token } } : {}) });
    sockets.push(s);
    return s;
  };

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_SERVER_URI;
    process.env.MONGODB_TEST_DB = db;
    process.env.NODE_ENV = 'test';
    process.env.WEB_ORIGINS = ORIGIN;
    process.env.NIGHT_MODE = 'laptop';
    process.env.HOST_PASSPHRASE_HASH = await hashPassphrase(PASS);
    app = await start();
  }, APP_WARMUP_TIMEOUT_MS);

  afterAll(async () => {
    for (const s of sockets) s.close();
    await app?.close();
    await dropTestDatabase(db);
    delete process.env.HOST_PASSPHRASE_HASH;
  });

  it('phones reconnect with their token; paused-game state survives; the laptop signs in again', async () => {
    const conn = app!.get<Connection>(getConnectionToken());
    const player = String((await conn.db!.collection('players').insertOne({ names: { en: 'Synthetic R', ar: null, hy: null }, color: '#101010', pronoun: 'he', active: true, isAdmin: false })).insertedId);

    // Laptop signs in, opens a night, approves the phone's first claim.
    const res = await fetch(`${base}/auth/host/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ passphrase: PASS }) });
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const host = connect('/host', { cookie });
    await once(host, 'connect');
    host.emit('openNight', { isTest: false });
    await once(host, 'hostView');
    const token = SessionService.newToken();
    const phone = connect('/play', { token });
    await once(phone, 'identity');
    phone.emit('claimPlayer', { playerId: player });
    host.emit('approvePlayer', { requestId: (await once<{ requestId: string }>(phone, 'claimPending')).requestId });
    expect(await once(phone, 'identity')).toEqual({ status: 'active', playerId: player });
    const nightId = (await app!.get(NightService).unfinishedNight())!._id;
    // a real (recoverable) saved game — P2-5: an unrecoverable save would be removed at startup instead
    const saved = createLiveGame(huesGame, { players: [player], joinOrder: [player], starter: player, settings: defaultSettings(huesGame.settingsSpec) }, { now: Date.now(), rng: seededRng(1) });
    await new MongoLiveStateStore(conn.models.LiveState!, conn.models.Night!, nightId).save({ ...saved, version: 3 } as LiveGame);

    // Restart.
    for (const s of sockets.splice(0)) s.close();
    await app!.close();
    app = await start();

    const back = connect('/play', { token });
    expect(await once(back, 'identity')).toEqual({ status: 'active', playerId: player }); // valid session survives
    const conn2 = app.get<Connection>(getConnectionToken());
    expect(await conn2.db!.collection('livestates').countDocuments({ night: nightId })).toBe(1); // kept for paused recovery
    expect(await conn2.db!.collection('nights').countDocuments({ status: 'open' })).toBe(1);
    expect((await fetch(`${base}/admin/status`, { headers: { cookie } })).status).toBe(401); // laptop must sign in again
    const oldHost = connect('/host', { cookie });
    expect((await once<Error>(oldHost, 'connect_error')).message).toMatch(/unauthorized/);
  });
});
