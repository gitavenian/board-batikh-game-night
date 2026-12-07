import mongoose, { type Connection, type Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { processImage } from '../src/modules/photos/image-processing';
import { solid } from './fixtures/images';
import { SYNTHETIC_CARDS, SYNTHETIC_PACKS, SYNTHETIC_PLAYERS } from './fixtures/synthetic';
import { dropAndClose, openTestConnection } from './helpers/mongo';

const mongoUp = inject('mongoAvailable');

describe.skipIf(!mongoUp)('models against local MongoDB (throwaway DB)', () => {
  let conn: Connection;
  let M: Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    M = conn.models as typeof M;
    await Promise.all(Object.values(M).map((model) => model.init()));
  });
  afterAll(async () => {
    if (conn) await dropAndClose(conn);
  });

  it('saves every synthetic player, pack and card', async () => {
    await M.Player!.insertMany(SYNTHETIC_PLAYERS);
    for (const packDef of SYNTHETIC_PACKS) {
      const pack = await M.Pack!.create(packDef);
      for (const card of SYNTHETIC_CARDS[packDef.name] ?? []) {
        await M.Card!.create({ ...card, pack: pack._id, game: packDef.game });
      }
    }
    expect(await M.Player!.countDocuments()).toBe(SYNTHETIC_PLAYERS.length);
    expect(await M.Card!.countDocuments()).toBe(Object.values(SYNTHETIC_CARDS).flat().length);
  });

  it('Player: duplicate English names stay allowed', async () => {
    await M.Player!.create([
      { names: { en: 'Same Name' }, color: '#111111', pronoun: 'he' },
      { names: { en: 'Same Name' }, color: '#222222', pronoun: 'she' },
    ]);
    expect(await M.Player!.countDocuments({ 'names.en': 'Same Name' })).toBe(2);
  });

  it('Player: normalization is stored in MongoDB, also through update queries', async () => {
    const created = await M.Player!.create({ names: { en: 'Normalize Me', ar: '   ', hy: '' }, color: '#abcdef', pronoun: 'he' });
    let raw = await conn.db!.collection('players').findOne({ _id: created._id });
    expect(raw).toMatchObject({ names: { en: 'Normalize Me', ar: null, hy: null }, color: '#ABCDEF' });
    expect(raw!.createdAt).toBeInstanceOf(Date);

    await M.Player!.findOneAndUpdate(
      { _id: created._id },
      { $set: { 'names.ar': ' مختبر ', 'names.hy': '  ', color: '#0a0b0c' } },
      { runValidators: true },
    );
    raw = await conn.db!.collection('players').findOne({ _id: created._id });
    expect(raw).toMatchObject({ names: { ar: 'مختبر', hy: null }, color: '#0A0B0C' });
  });

  it('card IDs are unique per GAME (any pack) but may repeat across games', async () => {
    const [p1, p2, p3] = await M.Pack!.create([
      { game: 'herd', language: 'en', style: 'A', name: 'Herd - English - A' },
      { game: 'herd', language: 'ar', style: 'B', name: 'Herd - Arabic - B' },
      { game: 'eay', language: 'en', style: 'C', name: 'EAY - English - C' },
    ]);
    await M.Card!.create({ cardId: 'XX-Q001', pack: p1._id, game: 'herd', cardType: 'question', text: 'one', tone: 'general' });
    await expect(M.Card!.create({ cardId: 'XX-Q001', pack: p2._id, game: 'herd', cardType: 'question', text: 'two', tone: 'general' })).rejects.toThrow(/duplicate key/);
    await expect(M.Card!.create({ cardId: 'XX-Q001', pack: p1._id, game: 'herd', cardType: 'question', text: 'dup', tone: 'general' })).rejects.toThrow(/duplicate key/);
    await M.Card!.create({ cardId: 'XX-Q001', pack: p3._id, game: 'eay', cardType: 'question', text: 'other game', tone: 'general' });
  });

  it('only one open night at a time', async () => {
    await M.Night!.create({ isTest: true });
    await expect(M.Night!.create({ isTest: false })).rejects.toThrow(/duplicate key/);
    await M.Night!.create({ isTest: false, status: 'ended', endedAt: new Date() });
  });

  it('one device session per player per night; one Seen per player+card', async () => {
    await M.Night!.deleteMany({});
    const player = (await M.Player!.create({ names: { en: 'Synthetic Session' }, color: '#654321', pronoun: 'he' }))._id;
    const night = (await M.Night!.create({ isTest: true, players: [player] }))._id;
    await M.DeviceSession!.create({ tokenHash: 'a'.repeat(64), player, night });
    await expect(M.DeviceSession!.create({ tokenHash: 'b'.repeat(64), player, night })).rejects.toThrow(/duplicate key/);
    const card = (await M.Card!.findOne({ game: 'fishy', cardType: 'question' }).lean<{ _id: mongoose.Types.ObjectId }>())!._id;
    await M.Seen!.create({ player, card });
    await expect(M.Seen!.create({ player, card })).rejects.toThrow(/duplicate key/);
  });

  it('photo data is not loaded by normal queries', async () => {
    const processed = await processImage(await solid(600, 600, 'png'), 'avatar');
    const photo = await M.Photo!.create(processed);
    const plain = await M.Photo!.findById(photo._id).lean();
    expect(plain).not.toHaveProperty('data');
    const withData = await M.Photo!.findById(photo._id).select('+data').lean();
    expect(Buffer.from((withData as { data: { buffer: ArrayBuffer } }).data.buffer).equals(processed.data)).toBe(true);
  });
});
