import mongoose, { type Connection, type Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { processImage } from '../src/modules/photos/image-processing';
import { applyPlayerImport, planPlayerImport, type PlayerImportFile, type PlayerImportRow } from '../src/modules/players/import/player-import';
import { PlayerSchema } from '../src/modules/players/schemas/player.schema';
import { solid } from './fixtures/images';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** SYNTHETIC players and images on isolated board_batikh_test_* databases — never the real dataset. */
const mongoUp = inject('mongoAvailable');

const avatarFiles = new Map<string, Buffer>();
const loadAvatar = async (path: string) => {
  const file = avatarFiles.get(path);
  if (!file) throw new Error(`no fixture ${path}`);
  return file;
};

const row = (key: string, over: Partial<PlayerImportRow> = {}): PlayerImportRow => ({
  key,
  names: { en: `Tester ${key}`, ar: null, hy: null },
  pronoun: 'he',
  color: '#123456',
  active: true,
  isAdmin: false,
  avatar: `avatars/${key}.webp`,
  ...over,
});
const file = (...players: PlayerImportRow[]): PlayerImportFile => ({ players });

describe('Player key (schema, in memory)', () => {
  const Player = mongoose.createConnection().model('KeyCheck', PlayerSchema);
  const base = { names: { en: 'Tester' }, color: '#123456', pronoun: 'he' };
  it('optional: missing, empty and null keys are stored as absent', async () => {
    for (const key of [undefined, null, '', '   ']) {
      const p = new Player({ ...base, key });
      await p.validate();
      expect(p.toObject()).not.toHaveProperty('key');
    }
  });
  it('valid keys are kept; invalid ones are rejected', async () => {
    expect(new Player({ ...base, key: ' alpha ' }).key).toBe('alpha');
    for (const bad of ['Alpha', 'a', 'bad key', '9lives', 'x'.repeat(33)]) {
      await expect(new Player({ ...base, key: bad }).validate()).rejects.toThrow(/key/);
    }
  });
});

describe.skipIf(!mongoUp)('player import (isolated test databases)', () => {
  const conns: Connection[] = [];
  async function freshDb(): Promise<{ conn: Connection; M: Record<string, Model<any>> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const conn = await openTestConnection({ autoIndex: false, autoCreate: false });
    conns.push(conn);
    registerModels(conn);
    return { conn, M: conn.models as Record<string, Model<any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  beforeAll(async () => {
    const colours: Record<string, string> = { alpha: '#aa0000', bravo: '#00aa00', charlie: '#0000aa', delta: '#aaaa00', alpha2: '#00aaaa' };
    for (const [k, c] of Object.entries(colours)) {
      const n = parseInt(c.slice(1), 16);
      const p = await processImage(await solid(600, 600, 'png', { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, alpha: 1 }), 'avatar');
      avatarFiles.set(`avatars/${k}.webp`, p.data);
    }
    avatarFiles.set('avatars/not-webp.png', await solid(512, 512, 'png'));
    avatarFiles.set('avatars/wrong-size.webp', (await processImage(await solid(900, 700, 'png'), 'meme')).data);
  });
  afterAll(async () => {
    for (const c of conns) await dropAndClose(c).catch(() => undefined);
  });

  const three = () => file(row('alpha', { isAdmin: true }), row('bravo', { pronoun: 'she', names: { en: 'Tester bravo', ar: 'مختبر', hy: 'Փորձ' } }), row('charlie'));

  it('key uniqueness (partial index): keyless players never conflict; an assigned key is unique', async () => {
    const { conn, M } = await freshDb();
    await M.Player!.init();
    await M.Player!.createIndexes();
    const ix = (await conn.db!.collection('players').listIndexes().toArray()).find((i) => JSON.stringify(i.key) === '{"key":1}');
    expect(ix).toMatchObject({ unique: true, partialFilterExpression: { key: { $type: 'string' } } });
    const base = { names: { en: 'Same Name' }, color: '#111111', pronoun: 'he' };
    await M.Player!.create([base, base, { ...base, key: 'alpha' }]); // two keyless + one keyed, same name
    await expect(M.Player!.create({ ...base, key: 'alpha' })).rejects.toThrow(/duplicate key/);
    expect(await M.Player!.countDocuments()).toBe(3);
  });

  it('preview is read-only: it does not even create the database', async () => {
    const { conn } = await freshDb();
    const plan = await planPlayerImport(conn, three(), loadAvatar);
    expect(plan.ready).toBe(true);
    expect(plan.summary).toMatchObject({ create: 3, update: 0, unchanged: 0, blocked: 0, photosNew: 3, photosReused: 0 });
    const dbs = (await conn.db!.admin().listDatabases({ nameOnly: true })).databases.map((d) => d.name);
    expect(dbs).not.toContain(conn.db!.databaseName);
  });

  it('apply creates players + avatar photos with the EXACT original bytes; re-import changes nothing', async () => {
    const { conn, M } = await freshDb();
    const r1 = await applyPlayerImport(conn, await planPlayerImport(conn, three(), loadAvatar), { confirmDatabase: conn.db!.databaseName });
    expect(r1).toMatchObject({ created: ['alpha', 'bravo', 'charlie'], photosCreated: 3, failed: null, verified: ['alpha', 'bravo', 'charlie'] });
    const alpha = await M.Player!.findOne({ key: 'alpha' }).lean<{ _id: unknown; photo: unknown; isAdmin: boolean }>();
    const photo = await M.Photo!.findById(alpha!.photo).select('+data').lean<{ kind: string; data: { buffer: Uint8Array } }>();
    expect(photo!.kind).toBe('avatar');
    expect(Buffer.from(photo!.data.buffer).equals(avatarFiles.get('avatars/alpha.webp')!)).toBe(true); // no recompression
    expect(await M.Player!.findOne({ key: 'bravo' }).lean()).toMatchObject({ names: { en: 'Tester bravo', ar: 'مختبر', hy: 'Փորձ' }, pronoun: 'she', color: '#123456' });

    const plan2 = await planPlayerImport(conn, three(), loadAvatar);
    expect(plan2.summary).toMatchObject({ create: 0, update: 0, unchanged: 3, photosNew: 0 });
    expect(plan2.rows.every((r) => r.photoAction === 'keep')).toBe(true);
    const r2 = await applyPlayerImport(conn, plan2, { confirmDatabase: conn.db!.databaseName });
    expect(r2.unchanged).toEqual(['alpha', 'bravo', 'charlie']);
    expect(await M.Player!.countDocuments()).toBe(3);
    expect(await M.Photo!.countDocuments()).toBe(3);
    expect(String((await M.Player!.findOne({ key: 'alpha' }).lean<{ _id: unknown }>())!._id)).toBe(String(alpha!._id)); // same identity
  });

  it('later /admin edits are never silently overwritten: preview shows the change, apply skips it unless --allow-updates', async () => {
    const { conn, M } = await freshDb();
    await applyPlayerImport(conn, await planPlayerImport(conn, three(), loadAvatar), { confirmDatabase: conn.db!.databaseName });
    const id = String((await M.Player!.findOne({ key: 'charlie' }).lean<{ _id: unknown }>())!._id);
    await M.Player!.updateOne({ key: 'charlie' }, { $set: { color: '#FF00FF', 'names.ar': 'تعديل' } }); // "admin" edit

    const plan = await planPlayerImport(conn, three(), loadAvatar);
    const charlie = plan.rows.find((r) => r.key === 'charlie')!;
    expect(charlie.action).toBe('update');
    expect(charlie.changes).toEqual(expect.arrayContaining([{ field: 'color', from: '#FF00FF', to: '#123456' }, { field: 'names.ar', from: 'تعديل', to: null }]));

    const skipped = await applyPlayerImport(conn, plan, { confirmDatabase: conn.db!.databaseName });
    expect(skipped.skippedUpdates).toEqual(['charlie']);
    expect(await M.Player!.findOne({ key: 'charlie' }).lean()).toMatchObject({ color: '#FF00FF' }); // admin edit kept

    const applied = await applyPlayerImport(conn, await planPlayerImport(conn, three(), loadAvatar), { confirmDatabase: conn.db!.databaseName, allowUpdates: true });
    expect(applied.updated).toEqual(['charlie']);
    const after = await M.Player!.findOne({ key: 'charlie' }).lean<{ _id: unknown; color: string }>();
    expect([String(after!._id), after!.color]).toEqual([id, '#123456']); // same _id, value restored
  });

  it('a replaced avatar leaves no orphan; an identical stored avatar is reused, not duplicated', async () => {
    const { conn, M } = await freshDb();
    await applyPlayerImport(conn, await planPlayerImport(conn, three(), loadAvatar), { confirmDatabase: conn.db!.databaseName });
    const changed = file(row('alpha', { isAdmin: true, avatar: 'avatars/alpha2.webp' }), ...three().players.slice(1));
    const plan = await planPlayerImport(conn, changed, loadAvatar);
    expect(plan.rows[0]).toMatchObject({ action: 'update', photoAction: 'create' });
    const r = await applyPlayerImport(conn, plan, { confirmDatabase: conn.db!.databaseName, allowUpdates: true });
    expect(r).toMatchObject({ updated: ['alpha'], photosCreated: 1, orphansRemoved: 1 });
    expect(await M.Photo!.countDocuments()).toBe(3);

    // An unreferenced avatar with the same bytes already stored → reused by the next player.
    const { conn: c2, M: M2 } = await freshDb();
    await applyPlayerImport(c2, await planPlayerImport(c2, file(row('alpha', { isAdmin: true })), loadAvatar), { confirmDatabase: c2.db!.databaseName });
    await M2.Player!.deleteOne({ key: 'alpha' }); // leaves its photo stored
    await M2.Player!.create({ key: 'zulu', names: { en: 'Admin' }, color: '#000000', pronoun: 'he', isAdmin: true });
    const reuse = await planPlayerImport(c2, file(row('delta', { avatar: 'avatars/alpha.webp' })), loadAvatar);
    expect(reuse.rows[0]).toMatchObject({ action: 'create', photoAction: 'reuse' });
    const rr = await applyPlayerImport(c2, reuse, { confirmDatabase: c2.db!.databaseName });
    expect(rr).toMatchObject({ created: ['delta'], photosCreated: 0, photosReused: 1 });
    expect(await M2.Photo!.countDocuments()).toBe(1);
  });

  it('single admin: zero or two in the file, or another admin already in the database, block the import', async () => {
    const { conn, M } = await freshDb();
    expect((await planPlayerImport(conn, file(row('alpha'), row('bravo')), loadAvatar)).errors.join()).toMatch(/Exactly one admin/);
    expect((await planPlayerImport(conn, file(row('alpha', { isAdmin: true }), row('bravo', { isAdmin: true })), loadAvatar)).ready).toBe(false);
    await M.Player!.create({ names: { en: 'Old admin' }, color: '#000000', pronoun: 'he', isAdmin: true }); // keyless admin
    const plan = await planPlayerImport(conn, three(), loadAvatar);
    expect(plan.ready).toBe(false);
    expect(plan.errors.join()).toMatch(/database \(not in file\) Old admin/);
    await expect(applyPlayerImport(conn, plan, { confirmDatabase: conn.db!.databaseName })).rejects.toThrow(/not ready/);
  });

  it('photo existence and kind: a dangling or non-avatar reference on an existing player blocks it', async () => {
    const { conn, M } = await freshDb();
    await M.Player!.create({ key: 'alpha', names: { en: 'Tester alpha' }, color: '#123456', pronoun: 'he', isAdmin: true, photo: new mongoose.Types.ObjectId() });
    const sticker = await M.Photo!.create(await processImage(await solid(300, 300, 'png', { r: 1, g: 2, b: 3, alpha: 0.5 }), 'sticker'));
    await M.Player!.create({ key: 'bravo', names: { en: 'Tester bravo' }, color: '#123456', pronoun: 'she', photo: sticker._id });
    const plan = await planPlayerImport(conn, three(), loadAvatar);
    expect(plan.rows[0]!.issues.join()).toMatch(/does not exist/);
    expect(plan.rows[1]!.issues.join()).toMatch(/is a sticker, not an avatar/);
    expect(plan.ready).toBe(false);
  });

  it('avatars that are not already valid stored avatars are reported, never converted', async () => {
    const { conn } = await freshDb();
    const plan = await planPlayerImport(conn, file(row('alpha', { isAdmin: true, avatar: 'avatars/not-webp.png' }), row('bravo', { avatar: 'avatars/wrong-size.webp' })), loadAvatar);
    expect(plan.rows[0]!.issues.join()).toMatch(/notStorableAsIs.*WebP/);
    expect(plan.rows[1]!.issues.join()).toMatch(/notStorableAsIs.*512×512/);
    expect(plan.ready).toBe(false);
  });

  it('validation: bad/duplicate keys, wrong he/she, invalid colours, missing he/she, duplicate avatars', async () => {
    const { conn } = await freshDb();
    const plan = await planPlayerImport(
      conn,
      file(
        row('alpha', { isAdmin: true }),
        row('alpha', { avatar: 'avatars/bravo.webp' }),
        row('Bad Key', { avatar: null }),
        row('charlie', { color: 'pink', avatar: null }),
        row('delta', { pronoun: 'they' as never, avatar: null }),
        row('echo', { pronoun: null, avatar: 'avatars/charlie.webp' }),
        row('foxtrot', { avatar: 'avatars/charlie.webp' }),
      ),
      loadAvatar,
    );
    const issue = (i: number) => plan.rows[i]!.issues.join(' | ');
    expect(issue(1)).toMatch(/used more than once/);
    expect(issue(2)).toMatch(/lowercase letters/);
    expect(issue(3)).toMatch(/color/);
    expect(issue(4)).toMatch(/"he" or "she"/);
    expect(plan.rows[5]!.needsOwnerInput).toEqual(['he/she']);
    expect(issue(6)).toMatch(/same image as "echo"/);
    expect(plan.ready).toBe(false);
  });

  it('partial failure: stops at the failing player, removes the photo it just created, and a re-run finishes safely', async () => {
    const { conn, M } = await freshDb();
    const plan = await planPlayerImport(conn, three(), loadAvatar);
    // Something else creates "bravo" between preview and apply → its insert fails (unique key).
    await M.Player!.init();
    await M.Player!.createIndexes();
    await M.Player!.create({ key: 'bravo', names: { en: 'Tester bravo' }, color: '#123456', pronoun: 'she' });
    const r = await applyPlayerImport(conn, plan, { confirmDatabase: conn.db!.databaseName });
    expect(r.failed).toMatchObject({ key: 'bravo', error: expect.stringMatching(/duplicate key/) });
    expect(r.created).toEqual(['alpha']); // charlie was not attempted
    expect(r.orphansRemoved).toBe(1); // bravo's new photo removed again
    expect(await M.Photo!.countDocuments()).toBe(1); // only alpha's, referenced

    const rerun = await applyPlayerImport(conn, await planPlayerImport(conn, three(), loadAvatar), { confirmDatabase: conn.db!.databaseName, allowUpdates: true });
    expect(rerun).toMatchObject({ created: ['charlie'], updated: ['bravo'], unchanged: ['alpha'], failed: null });
    expect(await M.Player!.countDocuments()).toBe(3);
    expect(await M.Photo!.countDocuments()).toBe(3);
    for (const p of await M.Player!.find().lean<{ photo: unknown }[]>()) expect(await M.Photo!.exists({ _id: p.photo, kind: 'avatar' })).toBeTruthy();
  });

  it('apply refuses a wrong database confirmation and keyless same-name players get a warning', async () => {
    const { conn, M } = await freshDb();
    await expect(applyPlayerImport(conn, await planPlayerImport(conn, three(), loadAvatar), { confirmDatabase: 'board_batikh' })).rejects.toThrow(/does not match/);
    await M.Player!.create({ names: { en: 'Tester charlie' }, color: '#123456', pronoun: 'he' });
    expect((await planPlayerImport(conn, three(), loadAvatar)).warnings.join()).toMatch(/without a key is already named "Tester charlie"/);
  });
});
