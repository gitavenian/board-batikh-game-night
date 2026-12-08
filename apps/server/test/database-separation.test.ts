import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { afterEach, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { assertAllowedKind, connectTarget } from '../scripts/connect-target';
import { APP_WARMUP_TIMEOUT_MS, warmUpAppModules } from './helpers/app';
import { allocateTestDbName, assertDroppable } from './helpers/mongo';

/**
 * Database separation: tests, seeds and cleanup can never reach board_batikh_dev, board_batikh or
 * unrelated databases. Nothing here connects to a real or development database.
 */
const mongoUp = inject('mongoAvailable');
const REPO_ROOT = join(__dirname, '..', '..', '..');

const ENV_KEYS = ['NODE_ENV', 'VITEST', 'DATA_SET', 'MONGODB_URI', 'MONGODB_TEST_DB'] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  vi.restoreAllMocks();
});

describe('cleanup only drops databases allocated by this test run', () => {
  it('refuses dev, real, unrelated and never-allocated test names', () => {
    for (const name of ['board_batikh', 'board_batikh_dev', 'jewellery', 'board_batikh_test_notmine0', undefined]) {
      expect(() => assertDroppable(name)).toThrow(/refusing to drop/);
    }
  });
  it('accepts a name it allocated itself', () => {
    const name = allocateTestDbName();
    expect(name).toMatch(/^board_batikh_test_[0-9a-f]{8}$/);
    expect(() => assertDroppable(name)).not.toThrow();
  });
});

describe('the server refuses non-test databases while tests run', () => {
  beforeAll(warmUpAppModules, APP_WARMUP_TIMEOUT_MS); // one-time module load (see helpers/app.ts)

  async function startApp(): Promise<void> {
    vi.resetModules();
    const { AppModule } = await import('../src/app.module');
    const { Test } = await import('@nestjs/testing');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    try {
      await app.listen(0, '127.0.0.1');
    } finally {
      await app.close().catch(() => undefined);
    }
  }

  it('no allocated test database → refuses (even if the URI names the dev database)', async () => {
    delete process.env.MONGODB_TEST_DB;
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/board_batikh_dev';
    await expect(startApp()).rejects.toThrow(/Automated tests must use an allocated board_batikh_test_\* database/);
  });

  it('DATA_SET=real during tests → refuses', async () => {
    delete process.env.MONGODB_TEST_DB;
    process.env.DATA_SET = 'real';
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    await expect(startApp()).rejects.toThrow(/Automated tests must use/);
  });

  it('a test database that conflicts with the URI → refuses', async () => {
    process.env.MONGODB_TEST_DB = 'board_batikh_test_abcd1234';
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/board_batikh';
    await expect(startApp()).rejects.toThrow(/conflicts with the test database/);
  });
});

describe('scripts refuse disallowed data sets BEFORE connecting', () => {
  it('seed:synthetic rules: synthetic/test allowed, real refused', () => {
    const allow = ['synthetic', 'test'] as const;
    expect(() => assertAllowedKind({ kind: 'real', dbName: 'board_batikh' }, allow, 'seed:synthetic')).toThrow(/refuses the REAL database "board_batikh"/);
    expect(() => assertAllowedKind({ kind: 'synthetic', dbName: 'board_batikh_dev' }, allow, 'seed:synthetic')).not.toThrow();
  });

  it('connectTarget with DATA_SET=real for the seed never opens a connection', async () => {
    const spy = vi.spyOn(mongoose, 'createConnection');
    delete process.env.VITEST; // simulate a normal terminal run (restored after the test)
    delete process.env.MONGODB_TEST_DB;
    process.env.NODE_ENV = 'development';
    process.env.DATA_SET = 'real';
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:1'; // unreachable on purpose — must not be used anyway
    await expect(connectTarget({ allow: ['synthetic', 'test'], purpose: 'seed:synthetic' })).rejects.toThrow(/refuses the REAL database/);
    expect(spy).not.toHaveBeenCalled();
  });

  it.skipIf(!mongoUp)('connectTarget verifies the live database before handing it out', async () => {
    const name = allocateTestDbName();
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.MONGODB_TEST_DB = name;
    const { conn, target } = await connectTarget({ allow: ['test'], purpose: 'check' });
    expect(target).toEqual({ kind: 'test', dbName: name });
    expect(conn.db?.databaseName).toBe(name);
    await conn.close(); // nothing was written, so no database was created
  });
});

describe('run-with-data-set launcher (pnpm dev:real / start:real / db:indexes:real)', () => {
  const launcher = join(REPO_ROOT, 'scripts', 'run-with-data-set.mjs');
  const cleanEnv = () => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.VITEST;
    delete env.MONGODB_TEST_DB;
    delete env.DATA_SET;
    return env;
  };

  it('keeps an argument containing spaces as ONE argument (e.g. a backup folder path)', () => {
    const run = spawnSync(process.execPath, [launcher, 'synthetic', 'node', '-e', '"console.log(JSON.stringify(process.argv.slice(1)))"', 'C:/synthetic folder/with spaces', 'plain'], {
      env: cleanEnv(),
      encoding: 'utf8',
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('["C:/synthetic folder/with spaces","plain"]');
  });

  it('sets DATA_SET for the child command only', () => {
    const run = spawnSync(process.execPath, [launcher, 'real', 'node', '-e', '"console.log(\'child sees DATA_SET=\'+process.env.DATA_SET)"'], {
      env: cleanEnv(),
      encoding: 'utf8',
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toMatch(/REAL data → board_batikh/);
    expect(run.stdout).toMatch(/child sees DATA_SET=real/);
  });

  it('rejects unknown data sets and refuses to run inside tests', () => {
    expect(spawnSync(process.execPath, [launcher, 'prod', 'node', '-v'], { env: cleanEnv(), encoding: 'utf8' }).status).toBe(2);
    const inTests = spawnSync(process.execPath, [launcher, 'real', 'node', '-v'], { env: { ...cleanEnv(), VITEST: 'true' }, encoding: 'utf8' });
    expect(inTests.status).toBe(2);
    expect(inTests.stderr).toMatch(/not allowed inside automated tests/);
  });
});
