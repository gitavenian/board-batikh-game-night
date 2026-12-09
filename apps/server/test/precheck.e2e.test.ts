import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hashPassphrase } from '../src/modules/auth/passphrase';
import { CorsIoAdapter } from '../src/modules/realtime/cors-io.adapter';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';

/**
 * Pre-game connection check (2026-12-09): anonymous /check namespace (origin rules of the game),
 * server→phone and phone→server acknowledgements, signed neutral test image through /photos,
 * verified vs connected counts without inflation, laptop-only status + CSRF-protected clear, and
 * NOTHING written to the database. Synthetic only.
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-check';
const ALL_OK = { frontend: 'ok', backend: 'ok', socket: 'ok', roundtrip: 'ok', image: 'ok', browser: 'ok', reconnect: 'ok' };

describe.skipIf(!mongoUp)('pre-game connection check (e2e)', () => {
  let app: INestApplication;
  let base: string;
  let conn: Connection;
  const db = allocateTestDbName();
  const open: Socket[] = [];
  let cookie = '';
  let csrf = '';

  const phone = (device: unknown, origin = ORIGIN) => {
    const s = io(`${base}/check`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin }, auth: { device }, reconnection: false, forceNew: true });
    open.push(s);
    return s;
  };
  const hello = (s: Socket) =>
    new Promise<{ imageUrl: string }>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('no hello')), 4000);
      s.once('hello', (h: { imageUrl: string }, ack: () => void) => {
        clearTimeout(t);
        ack();
        resolve(h);
      });
    });
  const status = async () => (await (await fetch(`${base}/check/host/status`, { headers: { cookie } })).json()) as { verified: number; connected: number; seen: number; devices: { label: string; failedSteps: string[]; rttMs: number | null }[] };
  const dev = (n: number) => n.toString(16).padStart(32, '0');

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_SERVER_URI;
    process.env.MONGODB_TEST_DB = db;
    process.env.NODE_ENV = 'test';
    process.env.WEB_ORIGINS = ORIGIN;
    process.env.NIGHT_MODE = 'laptop';
    process.env.HOST_PASSPHRASE_HASH = await hashPassphrase(PASS);
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.enableCors({ origin: [ORIGIN], credentials: true }); // as main.ts does
    app.useWebSocketAdapter(new CorsIoAdapter(app, [ORIGIN]));
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    conn = app.get<Connection>(getConnectionToken());
    const login = await fetch(`${base}/auth/host/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ passphrase: PASS }) });
    cookie = /bb_host=[^;]+/.exec(login.headers.get('set-cookie')!)![0];
    csrf = ((await login.json()) as { csrfToken: string }).csrfToken;
  }, APP_WARMUP_TIMEOUT_MS);

  afterAll(async () => {
    for (const s of open) s.close();
    await app?.close();
    await dropTestDatabase(db);
    delete process.env.HOST_PASSPHRASE_HASH;
  });

  it('phones: public ping, hello + ack both ways, signed neutral image, verified without inflation; laptop-only status', async () => {
    const ping = await fetch(`${base}/check/ping`, { headers: { origin: ORIGIN } });
    expect(ping.status).toBe(200);
    expect(ping.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect((await fetch(`${base}/check/host/status`)).status).toBe(401);

    const a = phone(dev(1));
    const h = await hello(a);
    expect(h.imageUrl).toMatch(/^\/photos\/000000000000000000000c4e\?e=\d+&s=/);
    const img = await fetch(`${base}${h.imageUrl}`, { headers: { referer: `${ORIGIN}/checkphone` } });
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/webp');
    expect(img.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect((await fetch(`${base}/photos/000000000000000000000c4e?e=1&s=bad`)).status).toBe(404); // still needs a valid signature
    expect(await a.timeout(3000).emitWithAck('probe', { n: 7 })).toMatchObject({ n: 7 });
    expect(await a.timeout(3000).emitWithAck('report', { steps: ALL_OK, browser: 'Synthetic · Test', rttMs: 12 })).toEqual({ verified: true });

    // same device reconnects / refreshes → still one device; a second device fails a step
    a.close();
    const a2 = phone(dev(1));
    await hello(a2);
    const b = phone(dev(2));
    await hello(b);
    expect(await b.timeout(3000).emitWithAck('report', { steps: { ...ALL_OK, image: 'failed' }, browser: 'Synthetic · Test' })).toEqual({ verified: false });
    let st = await status();
    expect(st).toMatchObject({ verified: 1, connected: 2, seen: 2 });
    expect(st.devices.map((d) => d.label)).toEqual(['Device 1', 'Device 2']);
    expect(st.devices[1]!.failedSteps).toEqual(['image']);
    // locked phone: verification kept, connection count drops
    a2.close();
    await new Promise((r) => setTimeout(r, 300));
    st = await status();
    expect(st).toMatchObject({ verified: 1, connected: 1 });
    expect(JSON.stringify(st)).not.toMatch(/Synthetic [a-z]|players|names/);
  });

  it('refuses bad device ids, foreign origins and bad reports; clear needs CSRF; nothing is written to the database', async () => {
    const bad = phone('not-a-device');
    const err = await new Promise<{ code: string }>((r) => bad.once('checkError', r));
    expect(err.code).toBe('badDevice');
    const foreign = phone(dev(3), 'http://evil.example');
    await expect(new Promise((_, rej) => foreign.once('connect_error', rej))).rejects.toBeTruthy();
    const c = phone(dev(4));
    await hello(c);
    expect(await c.timeout(3000).emitWithAck('report', { steps: { hacked: 'ok' }, browser: 'x' })).toEqual({ error: 'invalid' });

    expect((await fetch(`${base}/check/host/clear`, { method: 'POST', headers: { cookie, origin: ORIGIN } })).status).toBe(403);
    expect((await fetch(`${base}/check/host/clear`, { method: 'POST', headers: { cookie, origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: '{}' })).status).toBe(200);
    expect(await status()).toMatchObject({ verified: 0, seen: 0 });

    for (const name of ['players', 'nights', 'devicesessions', 'livestates', 'playthroughs', 'cardshowns', 'seens', 'askeds', 'photos']) expect(await conn.db!.collection(name).countDocuments(), name).toBe(0);
  });
});
