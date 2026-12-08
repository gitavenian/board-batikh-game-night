import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import mongoose, { type Connection } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { registerModels } from '../src/database/models';
import { createMissingIndexes, inspectIndexes, requiredIndexes } from '../src/database/index-verification';
import { APP_WARMUP_TIMEOUT_MS, warmUpAppModules } from './helpers/app';
import { dropAndClose, openTestConnection, TEST_SERVER_URI } from './helpers/mongo';

/**
 * Index protection, always against isolated throwaway databases (board_batikh_test_*), dropped after.
 * Connections here use autoIndex/autoCreate OFF so nothing is built behind our back.
 */
const mongoUp = inject('mongoAvailable');
const REQUIRED = 23; // 17 + restrictions (key unique, kind+card) + playthroughs (game+startedAt, night+game) + cardshowns (playthrough+card unique) + cardnamehistories (card unique) — 2026-12-08
const UNIQUE = 14;

const opened: Connection[] = [];
async function freshDb(): Promise<Connection> {
  const conn = await openTestConnection({ autoIndex: false, autoCreate: false });
  registerModels(conn);
  opened.push(conn);
  return conn;
}

afterAll(async () => {
  for (const conn of opened) await dropAndClose(conn).catch(() => undefined);
});

describe.skipIf(!mongoUp)('index verification + db:indexes logic', () => {
  it('reads the 23 required indexes (14 unique) from the schemas', async () => {
    const conn = await freshDb();
    const required = requiredIndexes(conn);
    expect(required).toHaveLength(REQUIRED);
    expect(required.filter((r) => r.unique)).toHaveLength(UNIQUE);
    expect(required.find((r) => r.collection === 'nights' && r.unique)?.partialFilterExpression).toEqual({ status: 'open' });
  });

  it('a fresh database has every required index missing', async () => {
    const report = await inspectIndexes(await freshDb());
    expect(report.ok).toBe(false);
    expect(report.results.filter((r) => r.status === 'missing')).toHaveLength(REQUIRED);
  });

  it('creates all missing indexes, then is idempotent', async () => {
    const conn = await freshDb();
    const first = await createMissingIndexes(conn);
    expect(first.created).toHaveLength(REQUIRED);
    expect(first.failed).toEqual([]);
    expect(first.report.ok).toBe(true);
    const second = await createMissingIndexes(conn);
    expect(second.created).toEqual([]);
    expect(second.report.ok).toBe(true);
  });

  it('never changes a misconfigured index and never deletes documents', async () => {
    const conn = await freshDb();
    const cards = conn.db!.collection('cards');
    const packId = new mongoose.Types.ObjectId();
    await cards.insertMany([
      { game: 'cah', pack: packId, cardId: 'XX-W001' },
      { game: 'cah', pack: packId, cardId: 'XX-W002' },
    ]);
    await cards.createIndex({ game: 1, cardId: 1 }, { name: 'wrong_not_unique' }); // should be UNIQUE

    const { report, created } = await createMissingIndexes(conn);
    const bad = report.results.find((r) => r.status === 'misconfigured');
    expect(bad?.required.collection).toBe('cards');
    expect(bad && 'problems' in bad ? bad.problems.join() : '').toMatch(/should be UNIQUE/);
    expect(report.ok).toBe(false);
    expect(created).toHaveLength(REQUIRED - 1); // everything else was created
    const indexes = await cards.listIndexes().toArray();
    expect(indexes.find((i) => i.name === 'wrong_not_unique')?.unique).toBeFalsy(); // untouched
    expect(await cards.countDocuments()).toBe(2); // records preserved
  });

  it('reports a unique index that cannot be built because of duplicates, keeps the data', async () => {
    const conn = await freshDb();
    const games = conn.db!.collection('games');
    await games.insertMany([{ key: 'cah' }, { key: 'cah' }]);
    const { failed, report } = await createMissingIndexes(conn);
    expect(failed.map((f) => f.index).join()).toMatch(/games \{key:1\} UNIQUE/);
    expect(failed[0]!.error).toMatch(/duplicate key/i);
    expect(report.ok).toBe(false);
    expect(await games.countDocuments()).toBe(2);
  });

  it('extra indexes are reported but left untouched', async () => {
    const conn = await freshDb();
    await createMissingIndexes(conn);
    await conn.db!.collection('players').createIndex({ color: 1 }, { name: 'extra_color' });
    const report = await inspectIndexes(conn);
    expect(report.ok).toBe(true);
    expect(report.extra.map((e) => e.index.name)).toContain('extra_color');
    expect((await conn.db!.collection('players').listIndexes().toArray()).some((i) => i.name === 'extra_color')).toBe(true);
  });
});

describe.skipIf(!mongoUp)('start-up guard (whole Nest app, isolated DB)', () => {
  beforeAll(warmUpAppModules, APP_WARMUP_TIMEOUT_MS); // one-time module load (see helpers/app.ts)
  const savedEnv = { NODE_ENV: process.env.NODE_ENV, MONGODB_URI: process.env.MONGODB_URI, MONGODB_TEST_DB: process.env.MONGODB_TEST_DB };
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close().catch(() => undefined);
    app = undefined;
    process.env.NODE_ENV = savedEnv.NODE_ENV;
    process.env.MONGODB_URI = savedEnv.MONGODB_URI;
    if (savedEnv.MONGODB_TEST_DB === undefined) delete process.env.MONGODB_TEST_DB;
    else process.env.MONGODB_TEST_DB = savedEnv.MONGODB_TEST_DB;
  });

  /** Config is read when the app's modules are imported, so set env first, then import fresh. */
  async function startApp(testDbName: string, nodeEnv: 'production' | 'test'): Promise<INestApplication> {
    process.env.MONGODB_URI = TEST_SERVER_URI; // server address only
    process.env.MONGODB_TEST_DB = testDbName; // allocated throwaway database
    process.env.NODE_ENV = nodeEnv;
    vi.resetModules();
    const { AppModule } = await import('../src/app.module');
    const { Test } = await import('@nestjs/testing');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    return app;
  }

  it('production + missing indexes → refuses to start and never listens', async () => {
    const conn = await freshDb();
    await expect(startApp(conn.name, 'production')).rejects.toThrow(/Refusing to start[\s\S]*MISSING[\s\S]*pnpm db:indexes/);
    expect(app!.getHttpServer().listening).toBe(false);
    // production mode built nothing by itself
    expect((await inspectIndexes(conn)).results.every((r) => r.status === 'missing')).toBe(true);
  });

  it('production after db:indexes logic → starts and serves /health on the isolated DB', async () => {
    const conn = await freshDb();
    await createMissingIndexes(conn);
    const started = await startApp(conn.name, 'production');
    expect(started.get<Connection>(getConnectionToken()).name).toBe(conn.name);
    const res = await fetch(`${(await started.getUrl()).replace('[::1]', '127.0.0.1')}/health`);
    expect(await res.json()).toMatchObject({ status: 'ok' });
  });

  it('production + misconfigured index → refuses to start', async () => {
    const conn = await freshDb();
    await conn.db!.collection('games').createIndex({ key: 1 }, { name: 'key_not_unique' });
    await createMissingIndexes(conn);
    await expect(startApp(conn.name, 'production')).rejects.toThrow(/MISCONFIGURED[\s\S]*games \{key:1\} UNIQUE/);
  });

  it('development/test mode builds indexes, then starts', async () => {
    const conn = await freshDb();
    await startApp(conn.name, 'test');
    expect((await inspectIndexes(conn)).ok).toBe(true);
  });

  it('development/test mode + duplicate data → index build failure is NOT silent: refuses to start, data kept', async () => {
    const conn = await freshDb();
    await conn.db!.collection('packs').insertMany([{ name: 'Same Name' }, { name: 'Same Name' }]);
    await expect(startApp(conn.name, 'test')).rejects.toThrow(/Refusing to start[\s\S]*Index build errors/);
    expect(await conn.db!.collection('packs').countDocuments()).toBe(2);
  });
});
