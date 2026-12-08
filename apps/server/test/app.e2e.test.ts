import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { CorsIoAdapter } from '../src/modules/realtime/cors-io.adapter';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

const mongoUp = inject('mongoAvailable');

describe.skipIf(!mongoUp)('server foundation (e2e, local MongoDB)', () => {
  let app: INestApplication;
  let baseUrl: string;
  const testDbName = allocateTestDbName();

  beforeAll(async () => {
    // Config is validated when the app modules are imported, so set the isolated DB first,
    // then import the app (otherwise it would connect to the dev database from .env).
    process.env.MONGODB_URI = TEST_SERVER_URI; // server address only
    process.env.MONGODB_TEST_DB = testDbName; // allocated throwaway database
    process.env.NODE_ENV = 'test';
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useWebSocketAdapter(new CorsIoAdapter(app, ['http://localhost:3000']));
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    baseUrl = baseUrl.replace('[::1]', '127.0.0.1');
  }, APP_WARMUP_TIMEOUT_MS); // first import of the whole app (see helpers/app.ts)


  afterAll(async () => {
    await app?.close();
    await dropTestDatabase(testDbName); // guarded: only databases allocated by this run
  });

  it('uses the isolated throwaway database, not the dev database', () => {
    const connection = app.get<Connection>(getConnectionToken());
    expect(connection.db?.databaseName).toBe(testDbName);
    expect(connection.name).toMatch(/^board_batikh_test_/);
  });

  it('GET /health reports ok with a connected database', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: 'ok', service: 'board-batikh-server', dataSet: 'test', database: { state: 'connected' } });
  });

  it('answers socket ping with pong', async () => {
    const socket: Socket = io(baseUrl, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: 'http://localhost:3000' } }); // origin is required
    const pong = await new Promise<{ clientSentAt: number; serverTime: number }>((resolve, reject) => {
      socket.on('connect', () => socket.emit('ping', { clientSentAt: 123 }));
      socket.on('pong', resolve);
      socket.on('connect_error', reject);
    });
    socket.close();
    expect(pong.clientSentAt).toBe(123);
    expect(typeof pong.serverTime).toBe('number');
  });
});
