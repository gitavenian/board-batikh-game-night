import { GAME_DISPLAY_NAMES, GAME_KEYS } from '@board-batikh/shared';
import mongoose, { type Connection, type Model } from 'mongoose';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { applyGameImport, planGameImport, type GameImportFile, type GameImportRow } from '../src/modules/content/import/game-import';
import { processImage } from '../src/modules/photos/image-processing';
import { cutout, garbage, solid } from './fixtures/images';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** SYNTHETIC sticker images on isolated board_batikh_test_* databases. */
const mongoUp = inject('mongoAvailable');

const images = new Map<string, Buffer>();
const loadImage = async (p: string) => {
  const img = images.get(p);
  if (!img) throw new Error(`no fixture ${p}`);
  return img;
};
const imageSize = async (d: Buffer) => {
  const m = await sharp(d).metadata();
  return { width: m.width ?? 0, height: m.height ?? 0 };
};
const allGames = (over: Partial<Record<string, Partial<GameImportRow>>> = {}): GameImportFile => ({
  games: GAME_KEYS.map((key) => ({ key, displayName: GAME_DISPLAY_NAMES[key], sticker: `stickers/${key}.png`, ...over[key] })),
});

// Sticker processing for all 8 games is CPU-heavy: under full-suite + browser load a test can exceed the default 15 s.
describe.skipIf(!mongoUp)('game import (isolated test databases)', { timeout: 60_000 }, () => {
  const conns: Connection[] = [];
  async function freshDb(): Promise<{ conn: Connection; M: Record<string, Model<any>> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const conn = await openTestConnection({ autoIndex: false, autoCreate: false });
    conns.push(conn);
    registerModels(conn);
    return { conn, M: conn.models as Record<string, Model<any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const plan = (conn: Connection, file = allGames()) => planGameImport(conn, file, loadImage, imageSize);

  beforeAll(async () => {
    let i = 0;
    for (const key of [...GAME_KEYS, 'cah-v2', 'champion', 'champion-v2']) {
      i += 1;
      images.set(`stickers/${key}.png`, await cutout(300 + i * 17, 420 - i * 9)); // distinct sizes → distinct images
    }
    images.set('stickers/opaque.png', await solid(512, 512, 'png'));
    images.set('stickers/broken.png', garbage());
  });
  afterAll(async () => {
    for (const c of conns) await dropAndClose(c).catch(() => undefined);
  });

  it('preview is read-only (no database created): 8 creates, stickers processed to 512×512 with transparency', async () => {
    const { conn } = await freshDb();
    const p = await plan(conn);
    expect(p.ready).toBe(true);
    expect(p.summary).toMatchObject({ create: 8, update: 0, unchanged: 0, blocked: 0, stickersNew: 8, stickersReused: 0 });
    for (const r of p.rows) expect(r.sticker).toMatchObject({ width: 512, height: 512, hasAlpha: true });
    const dbs = (await conn.db!.admin().listDatabases({ nameOnly: true })).databases.map((d) => d.name);
    expect(dbs).not.toContain(conn.db!.databaseName);
  });

  it('apply creates the 8 games with sticker photos; re-import changes nothing and keeps the same _ids', async () => {
    const { conn, M } = await freshDb();
    const p = await plan(conn);
    const r = await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName });
    expect(r).toMatchObject({ stickersCreated: 8, failed: null });
    expect(r.created).toHaveLength(8);
    const cah = await M.Game!.findOne({ key: 'cah' }).lean<{ _id: unknown; sticker: unknown; stickerChangedAt: Date; displayName: string }>();
    expect(cah!.displayName).toBe('Cards Against Humanity');
    expect(cah!.stickerChangedAt).toBeInstanceOf(Date);
    const sticker = await M.Photo!.findById(cah!.sticker).select('+data').lean<{ kind: string; width: number; hasAlpha: boolean; data: { buffer: Uint8Array } }>();
    expect(sticker).toMatchObject({ kind: 'sticker', width: 512, hasAlpha: true });
    expect(Buffer.from(sticker!.data.buffer).equals(p.stickers.get('cah')!.data)).toBe(true);

    const again = await plan(conn);
    expect(again.summary).toMatchObject({ create: 0, update: 0, unchanged: 8, stickersNew: 0 });
    expect(again.rows.every((row) => row.photoAction === 'keep')).toBe(true); // processing is deterministic
    await applyGameImport(conn, again, { confirmDatabase: conn.db!.databaseName });
    expect(await M.Game!.countDocuments()).toBe(8);
    expect(await M.Photo!.countDocuments()).toBe(8);
    expect(String((await M.Game!.findOne({ key: 'cah' }).lean<{ _id: unknown }>())!._id)).toBe(String(cah!._id));
  });

  // Image processing + several databases: slow when the whole suite runs in parallel (passes in ~2 s alone).
  it('a sticker change keeps the game _id, and PAST WINS show the new sticker; the old one is removed', { timeout: 45_000 }, async () => {
    const { conn, M } = await freshDb();
    await applyGameImport(conn, await plan(conn), { confirmDatabase: conn.db!.databaseName });
    const cah = await M.Game!.findOne({ key: 'cah' }).lean<{ _id: unknown; sticker: unknown; stickerChangedAt: Date }>();
    const winner = await M.Player!.create({ names: { en: 'Tester Winner' }, color: '#123456', pronoun: 'he' });
    const night = await M.Night!.create({ isTest: false, status: 'ended', endedAt: new Date(), players: [winner._id], gamesPlayed: [{ game: cah!._id, gameKey: 'cah', winners: [winner._id] }] });

    const changed = allGames({ cah: { sticker: 'stickers/cah-v2.png' } });
    const p = await plan(conn, changed);
    expect(p.rows.find((r) => r.key === 'cah')).toMatchObject({ action: 'update', photoAction: 'create' });
    const skipped = await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName });
    expect(skipped.skippedUpdates).toEqual(['cah']); // not without --allow-updates

    const later = new Date(Date.now() + 60_000);
    const r = await applyGameImport(conn, await plan(conn, changed), { confirmDatabase: conn.db!.databaseName, allowUpdates: true, now: () => later });
    expect(r).toMatchObject({ updated: ['cah'], stickersCreated: 1, orphansRemoved: 1 });
    const after = await M.Game!.findOne({ key: 'cah' }).lean<{ _id: unknown; sticker: unknown; stickerChangedAt: Date }>();
    expect(String(after!._id)).toBe(String(cah!._id));
    expect(after!.stickerChangedAt.getTime()).toBe(later.getTime());
    expect(await M.Photo!.exists({ _id: cah!.sticker })).toBeNull(); // old sticker gone (unreferenced)
    expect(await M.Photo!.countDocuments()).toBe(8);

    const past = await M.Night!.findById(night._id).populate({ path: 'gamesPlayed.game', populate: { path: 'sticker' } }).lean<{ gamesPlayed: { game: { sticker: { sha256: string } } }[] }>();
    expect(past!.gamesPlayed[0]!.game.sticker.sha256).toBe(p.stickers.get('cah')!.sha256); // the past win shows the NEW sticker
  });

  it('later /admin name edits are kept unless --allow-updates', async () => {
    const { conn, M } = await freshDb();
    await applyGameImport(conn, await plan(conn), { confirmDatabase: conn.db!.databaseName });
    await M.Game!.updateOne({ key: 'herd' }, { $set: { displayName: 'Herd (edited)' } });
    const p = await plan(conn);
    expect(p.rows.find((r) => r.key === 'herd')!.changes).toEqual([{ field: 'displayName', from: 'Herd (edited)', to: 'Herd Mentality' }]);
    await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName });
    expect((await M.Game!.findOne({ key: 'herd' }).lean<{ displayName: string }>())!.displayName).toBe('Herd (edited)');
  });

  it('existing games without stickers (e.g. seeded rows) get their sticker as an update, same _id', { timeout: 45_000 }, async () => {
    const { conn, M } = await freshDb();
    const seeded = await M.Game!.create({ key: 'hues', displayName: 'Hues and Cues' });
    const p = await plan(conn);
    expect(p.rows.find((r) => r.key === 'hues')).toMatchObject({ action: 'update', changes: [{ field: 'sticker', from: null, to: expect.stringMatching(/^sha /) }] });
    await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName, allowUpdates: true });
    const hues = await M.Game!.findOne({ key: 'hues' }).lean<{ _id: unknown; sticker: unknown }>();
    expect(String(hues!._id)).toBe(String(seeded._id));
    expect(hues!.sticker).toBeTruthy();
  });

  it('blocks: missing/unknown/duplicate games, invalid or opaque stickers, duplicate sticker images', async () => {
    const { conn } = await freshDb();
    const p = await plan(conn, {
      games: [
        { key: 'cah', displayName: 'Cards Against Humanity', sticker: 'stickers/cah.png' },
        { key: 'cah', displayName: 'Cards Against Humanity', sticker: 'stickers/eay.png' },
        { key: 'poker', displayName: 'Poker', sticker: null },
        { key: 'meme', displayName: 'What Do You Meme', sticker: 'stickers/broken.png' },
        { key: 'herd', displayName: 'Herd Mentality', sticker: 'stickers/opaque.png' },
        { key: 'fishy', displayName: 'Sounds Fishy', sticker: 'stickers/eay.png' },
      ],
    });
    expect(p.errors.join()).toMatch(/Missing games: eay, quiplash, wavelength, hues/);
    const issue = (i: number) => p.rows[i]!.issues.join(' | ');
    expect(issue(1)).toMatch(/listed more than once/);
    expect(issue(2)).toMatch(/unknown game key "poker"/);
    expect(issue(3)).toMatch(/sticker could not be read/);
    expect(issue(4)).toMatch(/noTransparency/);
    expect(issue(5)).toMatch(/same image as "cah"/);
    expect(p.ready).toBe(false);
  });

  it('sticker reference checks: dangling or non-sticker references on existing games block them', async () => {
    const { conn, M } = await freshDb();
    await M.Game!.create({ key: 'cah', displayName: 'Cards Against Humanity', sticker: new mongoose.Types.ObjectId() });
    const avatar = await M.Photo!.create(await processImage(await solid(600, 600, 'png'), 'avatar'));
    await M.Game!.create({ key: 'eay', displayName: 'Enough About You', sticker: avatar._id });
    const p = await plan(conn);
    expect(p.rows.find((r) => r.key === 'cah')!.issues.join()).toMatch(/does not exist/);
    expect(p.rows.find((r) => r.key === 'eay')!.issues.join()).toMatch(/is a avatar, not a sticker/);
    await expect(applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName })).rejects.toThrow(/not ready/);
  });

  it('reuses an identical stored sticker instead of duplicating it', async () => {
    const { conn, M } = await freshDb();
    const processed = await processImage(images.get('stickers/quiplash.png')!, 'sticker');
    await M.Photo!.create(processed); // stored, not yet referenced
    const p = await plan(conn);
    expect(p.rows.find((r) => r.key === 'quiplash')).toMatchObject({ photoAction: 'reuse' });
    const r = await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName });
    expect(r).toMatchObject({ stickersCreated: 7, stickersReused: 1 });
    expect(await M.Photo!.countDocuments()).toBe(8);
  });

  it('partial failure: stops, removes the sticker it just created, and a re-run finishes', async () => {
    const { conn, M } = await freshDb();
    const p = await plan(conn);
    await M.Game!.init();
    await M.Game!.createIndexes();
    await M.Game!.create({ key: 'eay', displayName: 'Enough About You' }); // appears between preview and apply
    const r = await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName });
    expect(r.failed).toMatchObject({ key: 'eay', error: expect.stringMatching(/duplicate key/) });
    expect(r.created).toEqual(['cah']);
    expect(await M.Photo!.countDocuments()).toBe(1); // eay's new sticker removed again
    const rerun = await applyGameImport(conn, await plan(conn), { confirmDatabase: conn.db!.databaseName, allowUpdates: true });
    expect(rerun.failed).toBeNull();
    expect(await M.Game!.countDocuments()).toBe(8);
    expect(await M.Photo!.countDocuments()).toBe(8);
    for (const g of await M.Game!.find().lean<{ sticker: unknown }[]>()) expect(await M.Photo!.exists({ _id: g.sticker, kind: 'sticker' })).toBeTruthy();
  });

  // ── Night champion sticker → global Settings (Option A) ──
  const withChampion = (sticker = 'stickers/champion.png', over: Parameters<typeof allGames>[0] = {}): GameImportFile => ({ ...allGames(over), champion: { sticker } });
  type SettingsLean = { _id: unknown; key: string; championSticker: unknown; championStickerChangedAt: Date | null; createdAt: Date; updatedAt: Date };

  it('combined import: 8 games + 1 global settings record + 9 sticker photos; the champion is not a Game; repeat changes nothing', async () => {
    const { conn, M } = await freshDb();
    const p = await plan(conn, withChampion());
    expect(p.ready).toBe(true);
    expect(p.summary).toMatchObject({ create: 8, stickersNew: 9, settings: 'create' });
    expect(p.champion!.sticker).toMatchObject({ width: 512, height: 512, hasAlpha: true });
    const r = await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName });
    expect(r).toMatchObject({ stickersCreated: 9, settings: 'created', failed: null });
    expect(r.verified).toContain('champion');
    expect(await M.Game!.countDocuments()).toBe(8);
    expect(await M.Settings!.countDocuments()).toBe(1);
    expect(await M.Photo!.countDocuments({ kind: 'sticker' })).toBe(9);
    const s = await M.Settings!.findOne().lean<SettingsLean>();
    expect(s).toMatchObject({ key: 'global', championStickerChangedAt: expect.any(Date), createdAt: expect.any(Date), updatedAt: expect.any(Date) });
    expect(await M.Photo!.exists({ _id: s!.championSticker, kind: 'sticker', sha256: p.championSticker!.sha256 })).toBeTruthy();

    const again = await plan(conn, withChampion());
    expect(again.summary).toMatchObject({ create: 0, unchanged: 8, stickersNew: 0, stickersReused: 0, settings: 'unchanged' });
    expect(again.champion!.photoAction).toBe('keep');
    const r2 = await applyGameImport(conn, again, { confirmDatabase: conn.db!.databaseName });
    expect(r2.settings).toBe('unchanged');
    const s2 = await M.Settings!.findOne().lean<SettingsLean>();
    expect(String(s2!._id)).toBe(String(s!._id));
    expect(s2!.updatedAt.getTime()).toBe(s!.updatedAt.getTime());
    expect(await M.Photo!.countDocuments()).toBe(9);
  });

  it('champion sticker replacement: same settings record, changed date set, old sticker removed; skipped without --allow-updates', async () => {
    const { conn, M } = await freshDb();
    await applyGameImport(conn, await plan(conn, withChampion()), { confirmDatabase: conn.db!.databaseName });
    const before = await M.Settings!.findOne().lean<SettingsLean>();
    const p = await plan(conn, withChampion('stickers/champion-v2.png'));
    expect(p.champion).toMatchObject({ action: 'update', photoAction: 'create', changes: [{ field: 'championSticker' }] });
    const skipped = await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName });
    expect(skipped).toMatchObject({ settings: 'skipped', skippedUpdates: ['champion'] });
    expect(String((await M.Settings!.findOne().lean<SettingsLean>())!.championSticker)).toBe(String(before!.championSticker));

    const later = new Date(Date.now() + 60_000);
    const r = await applyGameImport(conn, await plan(conn, withChampion('stickers/champion-v2.png')), { confirmDatabase: conn.db!.databaseName, allowUpdates: true, now: () => later });
    expect(r).toMatchObject({ settings: 'updated', stickersCreated: 1, orphansRemoved: 1 });
    const after = await M.Settings!.findOne().lean<SettingsLean>();
    expect(String(after!._id)).toBe(String(before!._id));
    expect(after!.championStickerChangedAt!.getTime()).toBe(later.getTime());
    expect(await M.Photo!.exists({ _id: before!.championSticker })).toBeNull();
    expect(await M.Photo!.countDocuments()).toBe(9);
    expect(await M.Game!.countDocuments()).toBe(8);
  });

  it('reference protection: a sticker still used by the champion (or a game) is never deleted; unrelated photos are never touched', async () => {
    const { conn, M } = await freshDb();
    // A sticker shared by the cah game AND the champion setting (e.g. set that way in /admin).
    const shared = await M.Photo!.create(await processImage(images.get('stickers/champion.png')!, 'sticker'));
    await M.Game!.create({ key: 'cah', displayName: 'Cards Against Humanity', sticker: shared._id });
    await M.Settings!.create({ key: 'global', championSticker: shared._id, championStickerChangedAt: new Date() });
    // Unrelated, unreferenced photos.
    const looseSticker = await M.Photo!.create(await processImage(images.get('stickers/cah-v2.png')!, 'sticker'));
    const looseAvatar = await M.Photo!.create(await processImage(await solid(600, 600, 'png'), 'avatar'));

    // cah gets its own sticker; the champion keeps the shared one → the shared photo must stay.
    const p = await plan(conn, withChampion());
    expect(p.ready).toBe(true);
    expect(p.champion).toMatchObject({ action: 'unchanged', photoAction: 'keep' });
    const r = await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName, allowUpdates: true });
    expect(r.failed).toBeNull();
    expect(r.orphansRemoved).toBe(0);
    expect(await M.Photo!.exists({ _id: shared._id })).toBeTruthy();
    expect(await M.Photo!.exists({ _id: looseSticker._id })).toBeTruthy();
    expect(await M.Photo!.exists({ _id: looseAvatar._id })).toBeTruthy();

    // Now the champion changes too → the shared photo is unused and is removed; loose photos stay.
    const r2 = await applyGameImport(conn, await plan(conn, withChampion('stickers/champion-v2.png')), { confirmDatabase: conn.db!.databaseName, allowUpdates: true });
    expect(r2).toMatchObject({ settings: 'updated', orphansRemoved: 1 });
    expect(await M.Photo!.exists({ _id: shared._id })).toBeNull();
    expect(await M.Photo!.exists({ _id: looseSticker._id })).toBeTruthy();
    expect(await M.Photo!.exists({ _id: looseAvatar._id })).toBeTruthy();
  });

  it('champion blocks: same image as a game, opaque or missing image, dangling or non-sticker existing reference', async () => {
    const { conn, M } = await freshDb();
    expect((await plan(conn, withChampion('stickers/hues.png'))).champion!.issues.join()).toMatch(/same image as game "hues"/);
    expect((await plan(conn, withChampion('stickers/opaque.png'))).champion!.issues.join()).toMatch(/noTransparency/);
    const noImage = await plan(conn, { ...allGames(), champion: { sticker: '' } });
    expect(noImage.champion!.issues.join()).toMatch(/needs a sticker/);
    expect(noImage.ready).toBe(false);

    await M.Settings!.create({ key: 'global', championSticker: new mongoose.Types.ObjectId() });
    const dangling = await plan(conn, withChampion());
    expect(dangling.champion!.issues.join()).toMatch(/does not exist/);
    await expect(applyGameImport(conn, dangling, { confirmDatabase: conn.db!.databaseName })).rejects.toThrow(/not ready/);

    const avatar = await M.Photo!.create(await processImage(await solid(600, 600, 'png'), 'avatar'));
    await M.Settings!.updateOne({ key: 'global' }, { $set: { championSticker: avatar._id } });
    expect((await plan(conn, withChampion())).champion!.issues.join()).toMatch(/is a avatar, not a sticker/);
  });

  it('settings without a champion entry are left untouched', async () => {
    const { conn, M } = await freshDb();
    await applyGameImport(conn, await plan(conn, withChampion()), { confirmDatabase: conn.db!.databaseName });
    const p = await plan(conn); // no champion entry
    expect(p.champion).toBeNull();
    expect(p.summary.settings).toBe('none');
    expect(p.warnings.join()).toMatch(/settings record is left unchanged/);
    expect((await applyGameImport(conn, p, { confirmDatabase: conn.db!.databaseName })).settings).toBe('none');
    expect(await M.Settings!.countDocuments({ championSticker: { $ne: null } })).toBe(1);
  });

  it('settings model: one record only (fixed key "global", unique index)', async () => {
    const { conn, M } = await freshDb();
    await M.Settings!.init();
    await M.Settings!.createIndexes();
    const first = await M.Settings!.create({});
    expect(first.get('key')).toBe('global');
    expect(first.get('championSticker')).toBeNull();
    await expect(M.Settings!.create({ key: 'global' })).rejects.toThrow(/duplicate key/);
    await expect(M.Settings!.create({ key: 'other' })).rejects.toThrow(/not a valid enum value/);
    expect(conn.db!.databaseName).toMatch(/^board_batikh_test_/);
  });

  it('refuses a wrong database confirmation', async () => {
    const { conn } = await freshDb();
    await expect(applyGameImport(conn, await plan(conn), { confirmDatabase: 'board_batikh' })).rejects.toThrow(/does not match/);
  });
});
