import type { Connection, Model } from 'mongoose';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { processImage, sha256Hex, type ProcessedPhoto } from '../src/modules/photos/image-processing';
import { cutout, solid } from './fixtures/images';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** Photo collection behaviour on an isolated board_batikh_test_* database (synthetic images only). */
const mongoUp = inject('mongoAvailable');

describe.skipIf(!mongoUp)('Photo collection (throwaway DB)', () => {
  let conn: Connection;
  let M: Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  let avatar: ProcessedPhoto;
  let sticker: ProcessedPhoto;

  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    M = conn.models as typeof M;
    await Promise.all(Object.values(M).map((model) => model.init()));
    avatar = await processImage(await solid(800, 600, 'jpeg'), 'avatar');
    sticker = await processImage(await cutout(400, 400), 'sticker');
  });
  afterAll(async () => {
    if (conn) await dropAndClose(conn);
  });

  it('stores a processed photo; normal queries never load the bytes; +data returns them exactly', async () => {
    const photo = await M.Photo!.create(avatar);
    const plain = await M.Photo!.findById(photo._id).lean();
    expect(plain).toMatchObject({ kind: 'avatar', mime: 'image/webp', width: 512, height: 512, size: avatar.size, hasAlpha: false, sha256: avatar.sha256 });
    expect(plain).not.toHaveProperty('data');
    expect(await M.Photo!.find({ kind: 'avatar' }).lean()).toSatisfy((rows: object[]) => rows.every((r) => !('data' in r)));
    const withData = await M.Photo!.findById(photo._id).select('+data').lean();
    const bytes = Buffer.from((withData as { data: { buffer: Uint8Array } }).data.buffer);
    expect(bytes.equals(avatar.data)).toBe(true);
    expect(sha256Hex(bytes)).toBe(plain!.sha256);
  });

  it('sha256 is indexed but NOT unique: the same image can be stored twice', async () => {
    const indexes = await conn.db!.collection('photos').listIndexes().toArray();
    const shaIndex = indexes.find((i) => JSON.stringify(i.key) === JSON.stringify({ sha256: 1 }));
    expect(shaIndex).toBeDefined();
    expect(shaIndex!.unique).toBeFalsy();
    await M.Photo!.create(sticker);
    await M.Photo!.create(sticker);
    expect(await M.Photo!.countDocuments({ sha256: sticker.sha256 })).toBe(2);
  });

  it('create / insertMany / bulkWrite insertOne all validate the real bytes', async () => {
    const lying = { ...avatar, width: 300 };
    await expect(M.Photo!.create(lying)).rejects.toThrow(/width/);
    await expect(M.Photo!.insertMany([lying])).rejects.toThrow(/width/);
    await expect(M.Photo!.bulkWrite([{ insertOne: { document: lying } }])).rejects.toThrow(/width/);
    const wrongKind = { ...avatar, kind: 'sticker' }; // opaque 512×512 → not a valid sticker
    await expect(M.Photo!.create(wrongKind)).rejects.toThrow(/hasAlpha/);
  });

  it('every update path is rejected (validation cannot be bypassed) and nothing changes', async () => {
    const photo = await M.Photo!.create(avatar);
    const bigger = await sharp(await solid(600, 600, 'png')).webp().toBuffer();
    const attempts: [string, () => Promise<unknown>][] = [
      ['updateOne', () => M.Photo!.updateOne({ _id: photo._id }, { $set: { width: 999 } })],
      ['updateMany', () => M.Photo!.updateMany({}, { $set: { kind: 'meme' } })],
      ['findOneAndUpdate', () => M.Photo!.findOneAndUpdate({ _id: photo._id }, { $set: { data: bigger } })],
      ['findByIdAndUpdate', () => M.Photo!.findByIdAndUpdate(photo._id, { $set: { sha256: 'b'.repeat(64) } })],
      ['replaceOne', () => M.Photo!.replaceOne({ _id: photo._id }, { ...avatar, width: 1 })],
      ['findOneAndReplace', () => M.Photo!.findOneAndReplace({ _id: photo._id }, { ...avatar, width: 1 })],
      ['bulkWrite updateOne', () => M.Photo!.bulkWrite([{ updateOne: { filter: { _id: photo._id }, update: { $set: { width: 1 } } } }])],
      ['bulkWrite replaceOne', () => M.Photo!.bulkWrite([{ replaceOne: { filter: { _id: photo._id }, replacement: { ...avatar } } }])],
    ];
    for (const [label, run] of attempts) {
      await expect(run(), label).rejects.toThrow(/Photos are immutable/);
    }
    // document API: immutable fields are not changed by save()
    const loaded = await M.Photo!.findById(photo._id);
    loaded!.width = 999;
    loaded!.hasAlpha = true;
    await loaded!.save();
    expect(await M.Photo!.findById(photo._id).lean()).toMatchObject({ width: 512, hasAlpha: false, sha256: avatar.sha256 });
  });

  it('existing references keep working: Player.photo, Game.sticker and meme Card.photo', async () => {
    const av = await M.Photo!.create(avatar);
    const st = await M.Photo!.create(sticker);
    const meme = await M.Photo!.create(await processImage(await solid(1200, 900, 'png'), 'meme'));
    const player = await M.Player!.create({ names: { en: 'Photo Tester' }, color: '#123456', pronoun: 'he', photo: av._id });
    const game = await M.Game!.create({ key: 'cah', displayName: 'Cards Against Humanity', sticker: st._id });
    const pack = await M.Pack!.create({ game: 'meme', kind: 'photos', style: 'General', name: 'Meme photos - Synthetic' });
    const card = await M.Card!.create({ cardId: 'SX-PG-001', pack: pack._id, game: 'meme', cardType: 'photo', photo: meme._id });

    const p = await M.Player!.findById(player._id).populate('photo').lean();
    const g = await M.Game!.findById(game._id).populate('sticker').lean();
    const c = await M.Card!.findById(card._id).populate('photo').lean();
    expect(p!.photo).toMatchObject({ kind: 'avatar', width: 512 });
    expect(g!.sticker).toMatchObject({ kind: 'sticker', hasAlpha: true });
    expect(c!.photo).toMatchObject({ kind: 'meme', width: 1200, height: 900 });
    for (const populated of [p!.photo, g!.sticker, c!.photo]) expect(populated).not.toHaveProperty('data'); // bytes never loaded
  });

});
