import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { GAME_KEYS } from '@board-batikh/shared';
import mongoose, { type Connection, type Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createBackup } from '../src/database/backup';
import { registerModels } from '../src/database/models';
import { inspectBackup, restoreBackup, restoreTargetRefusal } from '../src/database/restore';
import { FakeClock, seededRng } from '../src/modules/engine';
import { GameRunner, type RunnerTimers } from '../src/modules/gameplay/game-runner';
import { PresenceService } from '../src/modules/gameplay/presence.service';
import { NightService } from '../src/modules/night/night.service';
import { TrackingService } from '../src/modules/night/tracking.service';
import { processImage } from '../src/modules/photos/image-processing';
import { ContentHistoryService } from '../src/modules/selection/content-history.service';
import { ContentSnapshotService } from '../src/modules/selection/content-snapshot.service';
import { RestrictionService } from '../src/modules/selection/restriction.service';
import { sampleGame } from './engine/sample-game';
import { solid } from './fixtures/images';
import { allocateTestDbName, dropAndClose, dropTestDatabase, openTestConnection, TEST_SERVER_URI } from './helpers/mongo';

/** Restore — SYNTHETIC data only, into allocated board_batikh_test_* databases. */
const mongoUp = inject('mongoAvailable');
const { Binary, Decimal128, Double, Int32, Long } = mongoose.mongo.BSON;
/** A server address that cannot be reached: refusals must happen BEFORE any connection. */
const NO_SERVER = 'mongodb://127.0.0.1:1';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

describe('restore target names (unit)', () => {
  it('refuses real, dev and unrelated names; allows test and restore rehearsal databases', () => {
    expect(restoreTargetRefusal('board_batikh')).toMatch(/REAL database .* disabled/);
    expect(restoreTargetRefusal('board_batikh_dev')).toMatch(/refused/);
    for (const bad of ['admin', 'local', 'board_batikh_restore_', 'board_batikh_restore_ab', 'board_batikh_restore_Rehearsal', 'board_batikh_restore_../x', 'board_batikh_test_X1', 'other_db']) {
      expect(restoreTargetRefusal(bad)).not.toBeNull();
    }
    expect(restoreTargetRefusal('board_batikh_test_abcd1234')).toBeNull();
    expect(restoreTargetRefusal('board_batikh_restore_rehearsal_20261213t120000')).toBeNull();
  });
});

describe.skipIf(!mongoUp)('database restore (throwaway DBs)', () => {
  let source: Connection;
  let tmp: string;
  let backupPath: string;
  const created: string[] = [];
  const P: string[] = [];
  let photoId: mongoose.Types.ObjectId;
  let photoBytes: Buffer;
  let nightCreatedAt: Date;

  /** A copy of the good backup to damage in one test. */
  const copyBackup = (label: string) => {
    const dir = join(tmp, `copy-${label}`);
    cpSync(backupPath, dir, { recursive: true });
    return dir;
  };
  const manifestOf = (dir: string) => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const writeManifest = (dir: string, m: unknown) => writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  const target = () => {
    const name = allocateTestDbName();
    created.push(name);
    return name;
  };
  const openDb = async (name: string) => mongoose.createConnection(TEST_SERVER_URI, { dbName: name, autoIndex: false, autoCreate: false }).asPromise();
  const dbExists = async (name: string) => {
    const admin = await openDb('admin');
    try {
      const { databases } = await admin.db!.admin().listDatabases({ nameOnly: true });
      return databases.some((d) => d.name === name);
    } finally {
      await admin.close();
    }
  };

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'bb-restore-test-'));
    source = registerModels(await openTestConnection());
    expect(source.db!.databaseName).toMatch(/^board_batikh_test_/);
    const M = source.models as Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    await Promise.all(Object.values(M).map((m) => m.init()));
    for (const key of GAME_KEYS) await M.Game!.create({ key, displayName: `Synthetic ${key}`, sticker: new mongoose.Types.ObjectId() });
    for (const i of [1, 2, 3]) P.push(String((await M.Player!.create({ names: { en: `Synthetic ${i}` }, color: '#202020', pronoun: 'he' }))._id));
    const photo = await M.Photo!.create(await processImage(await solid(320, 240, 'jpeg'), 'avatar'));
    photoId = photo._id as mongoose.Types.ObjectId;
    photoBytes = Buffer.from(((await source.db!.collection('photos').findOne({ _id: photoId }))!.data as InstanceType<typeof Binary>).buffer);
    const pack = await M.Pack!.create({ game: 'fishy', language: 'en', style: 'S', name: 'Synthetic pack' });
    for (const i of [1, 2, 3]) await M.Card!.create({ cardId: `SY-Q00${i}`, pack: pack._id, game: 'fishy', cardType: 'question', text: `Synthetic ${i}?`, answer: `A${i}` });
    const night = new NightService(M.Night!, M.DeviceSession!, M.LiveState!, M.Player!, M.Game!);
    await night.recoverOnStartup();
    const finished = await night.openNight({ isTest: false });
    nightCreatedAt = (await M.Night!.findById(finished._id).lean<{ createdAt: Date }>())!.createdAt;
    await night.endNight(String(finished._id));
    // raw BSON type probe + index options (TTL, sparse, unique, partial, descending, compound)
    const probe = source.db!.collection('typeprobe');
    await probe.insertMany([
      { _id: new mongoose.Types.ObjectId(), i: new Int32(7), d: new Double(2.5), big: 1765000000000, huge: Long.fromString('9007199254740993'), dec: Decimal128.fromString('1.10'), bin: new Binary(Buffer.from([0, 1, 2, 255]), 0), at: new Date(1_700_000_000_123), nested: { arr: [new Int32(1), new Double(0.5), null], s: 'x' } },
      { _id: new mongoose.Types.ObjectId(), i: new Int32(-3), uniq: 'k1', expires: new Date(4_000_000_000_000) },
    ]);
    await probe.createIndex({ expires: 1 }, { expireAfterSeconds: 3600, name: 'ttl_expires' });
    await probe.createIndex({ uniq: 1 }, { unique: true, sparse: true, name: 'uniq_sparse' });
    await probe.createIndex({ i: -1, at: 1 }, { partialFilterExpression: { i: { $gt: 0 } }, name: 'partial_compound' });

    const result = await createBackup(source, tmp);
    expect(result.verified).toBe(true);
    backupPath = result.path;
  });

  afterAll(async () => {
    for (const name of created) await dropTestDatabase(name);
    if (source) await dropAndClose(source);
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  it('inspects the backup: collections, counts, bytes and photo count', () => {
    const r = inspectBackup(backupPath);
    if (!r.ok) throw new Error(r.problems.join('; '));
    expect(r.summary.sourceDatabase).toBe(source.db!.databaseName);
    expect(r.summary.photoCount).toBe(1);
    const counts = Object.fromEntries(r.summary.collections.map((c) => [c.name, c.count]));
    expect(counts).toMatchObject({ players: 3, photos: 1, cards: 3, packs: 1, nights: 1, typeprobe: 2, games: GAME_KEYS.length });
    expect(r.summary.totalBytes).toBeGreaterThan(photoBytes.length);
  });

  it('round-trips into a NEW database: counts, canonical hashes, indexes, photo bytes, ids, dates and BSON types', async () => {
    const name = target();
    const result = await restoreBackup({ dir: backupPath, targetDbName: name, uri: TEST_SERVER_URI });
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result.verification.ok).toBe(true);
    expect(result.verification.collections.every((c) => c.sha256Match && c.indexesMatch && c.count === c.expectedCount)).toBe(true);

    const conn = await openDb(name);
    try {
      // same canonical export as the source, collection by collection
      for (const c of (await source.db!.listCollections({}, { nameOnly: true }).toArray()).map((x) => x.name)) {
        const a = mongoose.mongo.BSON.EJSON.stringify(await source.db!.collection(c).find().sort({ _id: 1 }).toArray(), { relaxed: false });
        const b = mongoose.mongo.BSON.EJSON.stringify(await conn.db!.collection(c).find().sort({ _id: 1 }).toArray(), { relaxed: false });
        expect(sha(b)).toBe(sha(a));
      }
      // photo bytes identical, ObjectIds and Dates preserved
      const photo = await conn.db!.collection('photos').findOne({ _id: photoId });
      expect(Buffer.from((photo!.data as InstanceType<typeof Binary>).buffer).equals(photoBytes)).toBe(true);
      expect(sha(Buffer.from((photo!.data as InstanceType<typeof Binary>).buffer))).toBe(photo!.sha256);
      expect((await conn.db!.collection('players').find().sort({ _id: 1 }).toArray()).map((p) => String(p._id))).toEqual([...P].sort());
      const restoredNight = await conn.db!.collection('nights').findOne();
      expect(Object.values(restoredNight!).some((v) => v instanceof Date)).toBe(true);
      expect(restoredNight).toEqual(await source.db!.collection('nights').findOne());
      expect(nightCreatedAt === undefined || restoredNight!.createdAt.getTime() === nightCreatedAt.getTime()).toBe(true);
      // stored BSON types (not only the canonical text) match the source
      const typesOf = async (db: Connection) =>
        db.db!.collection('typeprobe').aggregate([{ $sort: { _id: 1 } }, { $project: { i: { $type: '$i' }, d: { $type: '$d' }, big: { $type: '$big' }, huge: { $type: '$huge' }, dec: { $type: '$dec' }, bin: { $type: '$bin' }, at: { $type: '$at' }, n0: { $type: { $arrayElemAt: ['$nested.arr', 0] } }, n1: { $type: { $arrayElemAt: ['$nested.arr', 1] } } } }]).toArray();
      const restoredTypes = await typesOf(conn);
      expect(restoredTypes).toEqual(await typesOf(source));
      expect(restoredTypes[0]).toMatchObject({ i: 'int', d: 'double', big: 'double', huge: 'long', dec: 'decimal', bin: 'binData', at: 'date', n0: 'int', n1: 'double' });
      // index options kept: unique + partial (players.key), TTL, sparse
      const idx = (await conn.db!.collection('players').indexes()).find((i) => i.unique && i.partialFilterExpression);
      expect(idx).toMatchObject({ key: { key: 1 }, unique: true, partialFilterExpression: { key: { $type: 'string' } } });
      const probeIdx = await conn.db!.collection('typeprobe').indexes();
      expect(probeIdx.find((i) => i.name === 'ttl_expires')).toMatchObject({ expireAfterSeconds: 3600 });
      expect(probeIdx.find((i) => i.name === 'uniq_sparse')).toMatchObject({ unique: true, sparse: true });
      await expect(conn.db!.collection('typeprobe').insertOne({ uniq: 'k1' })).rejects.toThrow(/duplicate key/);
    } finally {
      await conn.close();
    }
  });

  it('an isolated game session runs on the restored data (night + live game)', async () => {
    const name = target();
    expect((await restoreBackup({ dir: backupPath, targetDbName: name, uri: TEST_SERVER_URI })).ok).toBe(true);
    const conn = registerModels(await openDb(name));
    const runners: GameRunner[] = [];
    try {
      const M = conn.models as Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
      const night = new NightService(M.Night!, M.DeviceSession!, M.LiveState!, M.Player!, M.Game!);
      await night.recoverOnStartup();
      const nightId = String((await night.openNight({ isTest: true }))._id);
      for (const p of P) await night.join(nightId, p, { hostApproved: true });
      const presence = new PresenceService();
      for (const p of P) presence.connected(p);
      const tracking = new TrackingService(M.Seen!, M.Asked!);
      const history = new ContentHistoryService(M.Playthrough!, M.CardShown!, M.CardNameHistory!, tracking, M.Night! as never, M.Player! as never);
      const restrictions = new RestrictionService(M.Restriction!, M.Player!, M.Card!);
      const snapshots = new ContentSnapshotService(M.Pack!, M.Card!, M.Player!, M.Seen!, M.Asked!, M.Settings!, history, restrictions);
      const timers: RunnerTimers = { set: () => 0, clear: () => undefined };
      const runner = new GameRunner({ liveStates: M.LiveState!, nights: M.Night!, night, snapshots, history, presence, modules: [sampleGame] as never, clock: new FakeClock(5_000_000), rng: seededRng(3), timers });
      runners.push(runner);
      const live = await runner.start({ night: nightId, game: 'cah' });
      expect([...live.players].sort()).toEqual([...P].sort());
      expect(await M.LiveState!.countDocuments()).toBe(1);
      // the open-night unique partial index is live on the restored database
      await expect(M.Night!.collection.insertOne({ status: 'open', players: [], gamesPlayed: [] })).rejects.toThrow(/duplicate key/);
    } finally {
      for (const r of runners) r.dispose();
      await conn.close();
    }
  });

  it('refuses real, dev and unrelated targets before connecting', async () => {
    for (const t of ['board_batikh', 'board_batikh_dev', 'something_else']) {
      const r = await restoreBackup({ dir: backupPath, targetDbName: t, uri: NO_SERVER });
      expect(r).toMatchObject({ ok: false, refused: true });
    }
    expect(((await restoreBackup({ dir: backupPath, targetDbName: 'board_batikh', uri: NO_SERVER })) as { reason: string }).reason).toMatch(/REAL database/);
  });

  it('refuses a non-empty target and leaves it untouched', async () => {
    const name = target();
    const conn = await openDb(name);
    try {
      await conn.db!.collection('players').insertOne({ marker: 1 });
      const r = await restoreBackup({ dir: backupPath, targetDbName: name, uri: TEST_SERVER_URI });
      expect(r).toMatchObject({ ok: false, refused: true });
      expect((r as { reason: string }).reason).toMatch(/already exists/);
      expect(await conn.db!.collection('players').countDocuments()).toBe(1);
      expect((await conn.db!.listCollections().toArray()).length).toBe(1);
    } finally {
      await conn.close();
    }
  });

  it('refuses damaged or ambiguous backups (inspection) without touching any database', async () => {
    const cases: [string, (dir: string) => void, RegExp][] = [
      ['missing-manifest', (d) => unlinkSync(join(d, 'manifest.json')), /manifest\.json missing/],
      ['tampered', (d) => { const f = join(d, 'players.ejson'); const t = readFileSync(f, 'utf8'); writeFileSync(f, t.replace('Synthetic 1', 'Synthetic 9')); }, /players\.ejson does not match/],
      ['truncated', (d) => { const f = join(d, 'cards.ejson'); const t = readFileSync(f, 'utf8').slice(0, 40); writeFileSync(f, t); const m = manifestOf(d); m.collections.cards.sha256 = sha(t); writeManifest(d, m); }, /cards\.ejson is not valid Extended JSON/],
      ['count', (d) => { const m = manifestOf(d); m.collections.players.count = 4; writeManifest(d, m); }, /players: 3 documents in the file but the manifest says 4/],
      ['missing-indexes', (d) => unlinkSync(join(d, 'cards.indexes.json')), /file missing: cards\.indexes\.json/],
      ['missing-data', (d) => unlinkSync(join(d, 'photos.ejson')), /file missing: photos\.ejson/],
      ['traversal', (d) => { const m = manifestOf(d); m.collections['../evil'] = m.collections.players; writeManifest(d, m); }, /unsafe collection names/],
      ['extra-file', (d) => writeFileSync(join(d, 'notes.txt'), 'x'), /unexpected entry in backup folder: notes\.txt/],
      ['index-names', (d) => { const m = manifestOf(d); m.collections.cards.indexes = ['_id_']; writeManifest(d, m); }, /cards\.indexes\.json does not match the index names/],
      ['bad-manifest', (d) => writeFileSync(join(d, 'manifest.json'), '{ not json'), /manifest\.json is not valid JSON/],
    ];
    for (const [label, damage, expected] of cases) {
      const dir = copyBackup(label);
      damage(dir);
      const inspected = inspectBackup(dir);
      expect(inspected.ok, label).toBe(false);
      expect((inspected as { problems: string[] }).problems.join('\n'), label).toMatch(expected);
      const r = await restoreBackup({ dir, targetDbName: 'board_batikh_test_neverused1', uri: NO_SERVER });
      expect(r, label).toMatchObject({ ok: false, refused: true, reason: 'backup failed inspection' });
    }
    expect(inspectBackup(join(tmp, 'does-not-exist'))).toMatchObject({ ok: false });
    expect(await dbExists('board_batikh_test_neverused1')).toBe(false);
  });

  it('a failure mid-apply drops the new target database and says so', async () => {
    const name = target();
    let written = 0;
    const r = await restoreBackup({
      dir: backupPath,
      targetDbName: name,
      uri: TEST_SERVER_URI,
      afterCollection: () => {
        if (++written === 3) throw new Error('simulated failure');
      },
    });
    expect(r).toMatchObject({ ok: false, refused: false, stage: 'apply', reason: 'simulated failure', targetDropped: true });
    expect(await dbExists(name)).toBe(false);
  });

  it('the backup folder itself is never modified', () => {
    expect(existsSync(join(backupPath, 'manifest.json'))).toBe(true);
    expect(inspectBackup(backupPath).ok).toBe(true);
  });
});
