import mongoose, { type Connection, type Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { hashDeviceToken } from '../src/modules/night/schemas/device-session.schema';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** Night / DeviceSession / LiveState / Seen / Asked — SYNTHETIC data on an isolated test database. */
const mongoUp = inject('mongoAvailable');

describe.skipIf(!mongoUp)('night and session models (isolated test database)', () => {
  let conn: Connection;
  let M: Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const ids: Record<string, mongoose.Types.ObjectId> = {};

  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    expect(conn.db!.databaseName).toMatch(/^board_batikh_test_/);
    M = conn.models as typeof M;
    await Promise.all(Object.values(M).map((m) => m.init()));
    const players = await M.Player!.create([
      { names: { en: 'Synthetic A' }, color: '#111111', pronoun: 'he' },
      { names: { en: 'Synthetic B' }, color: '#222222', pronoun: 'she' },
      { names: { en: 'Synthetic C' }, color: '#333333', pronoun: 'she' },
    ]);
    [ids.a, ids.b, ids.c] = players.map((p: { _id: unknown }) => p._id as mongoose.Types.ObjectId);
    for (const key of ['cah', 'wavelength', 'fishy', 'eay'] as const) ids[key] = (await M.Game!.create({ key, displayName: `Synthetic ${key}` }))._id as mongoose.Types.ObjectId;
    const packs = await M.Pack!.create([
      { game: 'fishy', language: 'en', style: 'S', name: 'Fishy - English - Synthetic' },
      { game: 'eay', language: 'en', style: 'S', name: 'EAY - English - Synthetic' },
    ]);
    const cards = await M.Card!.create([
      { cardId: 'SF-Q001', pack: packs[0]!._id, game: 'fishy', cardType: 'question', text: 'Synthetic question?', answer: 'Synthetic answer' },
      { cardId: 'SE-Q001', pack: packs[1]!._id, game: 'eay', cardType: 'question', text: 'What did {player} test?', tone: 'general' },
      { cardId: 'SE-H001', pack: packs[1]!._id, game: 'eay', cardType: 'helpTopic', text: 'Tests' },
    ]);
    [ids.fishyQ, ids.eayQ, ids.eayHelp] = cards.map((c: { _id: unknown }) => c._id as mongoose.Types.ObjectId);
  });
  afterAll(async () => {
    if (conn) await dropAndClose(conn);
  });
  const errors = async (p: Promise<unknown>) => {
    try {
      await p;
      return '';
    } catch (e) {
      return (e as Error).message;
    }
  };

  it('only one open night at a time; ended nights need endedAt, open nights must not have it', async () => {
    const open = await M.Night!.create({ isTest: false, players: [ids.a] });
    expect(await errors(M.Night!.create({ isTest: true }))).toMatch(/duplicate key/);
    expect(await errors(M.Night!.create({ isTest: false, status: 'ended' }))).toMatch(/endedAt/);
    expect(await errors(M.Night!.create({ isTest: false, status: 'ended', endedAt: new Date() }))).toBe('');
    open.set('endedAt', new Date());
    expect(await errors(open.save())).toMatch(/An open night has no endedAt/);
    await M.Night!.deleteMany({});
  });

  it('games played must reference an existing Game with the same key; history shows the CURRENT sticker', async () => {
    const night = await M.Night!.create({ isTest: false, players: [ids.a, ids.b] });
    night.gamesPlayed.push({ game: new mongoose.Types.ObjectId(), gameKey: 'cah', winners: [ids.a] });
    expect(await errors(night.save())).toMatch(/Game does not exist/);
    night.gamesPlayed.splice(0, 1, { game: ids.cah, gameKey: 'fishy', winners: [ids.a] });
    expect(await errors(night.save())).toMatch(/gameKey must match the Game \("cah"\)/);
    night.gamesPlayed.splice(0, 1, { game: ids.cah, gameKey: 'cah', winners: [ids.a] });
    await night.save();

    const sticker = new mongoose.Types.ObjectId();
    await M.Game!.updateOne({ _id: ids.cah }, { $set: { sticker } }); // sticker changed later
    const past = await M.Night!.findById(night._id).populate('gamesPlayed.game').lean<{ gamesPlayed: { game: { sticker: unknown } }[] }>();
    expect(String(past!.gamesPlayed[0]!.game.sticker)).toBe(String(sticker));
    await M.Night!.deleteMany({});
  });

  it('winners: unique per game, real players while the night is open; Wavelength team name rules', async () => {
    const night = await M.Night!.create({ isTest: false, players: [ids.a, ids.b] });
    night.gamesPlayed.push({ game: ids.cah, gameKey: 'cah', winners: [ids.a, ids.a] });
    expect(await errors(night.save())).toMatch(/only be listed once/);
    night.gamesPlayed.splice(0, 1, { game: ids.cah, gameKey: 'cah', winners: [new mongoose.Types.ObjectId()] });
    expect(await errors(night.save())).toMatch(/Unknown player/);
    night.gamesPlayed.splice(0, 1, { game: ids.wavelength, gameKey: 'wavelength', winners: [ids.a, ids.b] });
    expect(await errors(night.save())).toMatch(/needs the winning team name/);
    night.gamesPlayed.splice(0, 1, { game: ids.cah, gameKey: 'cah', winners: [ids.a], teamName: 'Team X' });
    expect(await errors(night.save())).toMatch(/Only a won Wavelength game has a team name/);
    night.gamesPlayed.splice(0, 1, { game: ids.wavelength, gameKey: 'wavelength', winners: [], cancelled: true, teamName: 'Team X' });
    expect(await errors(night.save())).toMatch(/Only a won Wavelength game has a team name/);
    night.gamesPlayed.splice(0, 1, { game: ids.wavelength, gameKey: 'wavelength', winners: [ids.a, ids.b], teamName: 'Team Synthetic' });
    night.gamesPlayed.push({ game: ids.cah, gameKey: 'cah', winners: [], cancelled: true });
    await night.save();
    expect(await errors(M.Night!.create({ isTest: true, players: [new mongoose.Types.ObjectId()] }))).toMatch(/duplicate key|Unknown player/);
    await M.Night!.deleteMany({});
  });

  it('ended nights are history: players are not re-checked (deleted-player handling is pending)', async () => {
    const ghost = new mongoose.Types.ObjectId();
    const ended = await M.Night!.create({ isTest: false, status: 'ended', endedAt: new Date(), players: [ghost], gamesPlayed: [{ game: ids.cah, gameKey: 'cah', winners: [ghost] }] });
    expect(ended._id).toBeTruthy();
    await M.Night!.deleteMany({});
  });

  it('device sessions: open night only, joined players only, token hash never returned or serialized; take-over keeps one session', async () => {
    const night = await M.Night!.create({ isTest: true, players: [ids.a, ids.b] });
    const tokenA = hashDeviceToken('synthetic-phone-1');
    expect(await errors(M.DeviceSession!.create({ tokenHash: tokenA, player: ids.c, night: night._id }))).toMatch(/has not joined this night/);
    expect(await errors(M.DeviceSession!.create({ tokenHash: tokenA, player: ids.a, night: new mongoose.Types.ObjectId() }))).toMatch(/Night does not exist/);
    const s = await M.DeviceSession!.create({ tokenHash: tokenA, player: ids.a, night: night._id });

    expect(JSON.stringify(s.toJSON())).not.toContain(tokenA);
    expect(JSON.stringify(s.toObject())).not.toContain(tokenA);
    const plain = await M.DeviceSession!.findById(s._id).lean();
    expect(plain).not.toHaveProperty('tokenHash');
    expect(String((await M.DeviceSession!.findOne({ tokenHash: tokenA }).lean<{ player: unknown }>())!.player)).toBe(String(ids.a)); // lookup BY hash

    expect(await errors(M.DeviceSession!.create({ tokenHash: tokenA, player: ids.b, night: night._id }))).toMatch(/duplicate key/); // same token, other player
    expect(await errors(M.DeviceSession!.create({ tokenHash: hashDeviceToken('synthetic-phone-2'), player: ids.a, night: night._id }))).toMatch(/duplicate key/);

    // Take over: the player's ONE session moves to the new device's token.
    const tokenNew = hashDeviceToken('synthetic-phone-2');
    await M.DeviceSession!.updateOne({ night: night._id, player: ids.a }, { $set: { tokenHash: tokenNew, lastSeenAt: new Date() } });
    expect(await M.DeviceSession!.countDocuments({ night: night._id, player: ids.a })).toBe(1);
    expect(await M.DeviceSession!.exists({ tokenHash: tokenA })).toBeNull();

    await M.Night!.updateOne({ _id: night._id }, { $set: { status: 'ended', endedAt: new Date() } });
    expect(await errors(M.DeviceSession!.create({ tokenHash: hashDeviceToken('synthetic-phone-3'), player: ids.b, night: night._id }))).toMatch(/only belong to the open night/);
    await M.DeviceSession!.deleteMany({});
    await M.Night!.deleteMany({});
  });

  it('LiveState: one document, whole-number version', async () => {
    const night = new mongoose.Types.ObjectId();
    await M.LiveState!.create({ night, version: 0, state: { phase: 'lobby' } });
    expect(await errors(M.LiveState!.create({ night, version: 1, state: {} }))).toMatch(/duplicate key/);
    expect(await errors(new M.LiveState!({ night, version: 1.5, state: {} }).validate())).toMatch(/whole number/);
    await M.LiveState!.deleteMany({});
  });

  it('Seen / Asked: right card kind, existing player, no duplicates; kept when a test night is deleted', async () => {
    const testNight = await M.Night!.create({ isTest: true, players: [ids.a] });
    await M.Seen!.create({ player: ids.a, card: ids.fishyQ });
    expect(await errors(M.Seen!.create({ player: ids.a, card: ids.fishyQ }))).toMatch(/duplicate key/);
    expect(await errors(M.Seen!.create({ player: ids.a, card: ids.eayQ }))).toMatch(/Must be a Sounds Fishy question, Quiplash prompt or Wavelength warm-up card/);
    // Quiplash owner-only Test Night Seen: a Quiplash prompt is a valid Seen card (synthetic, inserted raw)
    const qlPrompt = (await M.Card!.collection.insertOne({ cardId: 'SQ-P001', game: 'quiplash', cardType: 'prompt', text: 'Synthetic prompt', safetyQuips: ['SAFE-A', 'SAFE-B'] })).insertedId;
    await M.Seen!.create({ player: ids.a, card: qlPrompt });
    await M.Seen!.deleteOne({ card: qlPrompt });
    await M.Card!.collection.deleteOne({ _id: qlPrompt });
    expect(await errors(M.Seen!.create({ player: new mongoose.Types.ObjectId(), card: ids.fishyQ }))).toMatch(/Player does not exist/);
    await M.Asked!.create({ subject: ids.b, card: ids.eayQ });
    await M.Asked!.create({ subject: ids.a, card: ids.eayQ }); // same question about another subject is fine
    expect(await errors(M.Asked!.create({ subject: ids.b, card: ids.eayQ }))).toMatch(/duplicate key/);
    expect(await errors(M.Asked!.create({ subject: ids.b, card: ids.eayHelp }))).toMatch(/Must be a Enough About You question card/);
    expect(await errors(M.Asked!.create({ subject: ids.b, card: ids.fishyQ }))).toMatch(/Must be a Enough About You question card/);
    expect(await errors(M.Asked!.create({ subject: ids.b, card: new mongoose.Types.ObjectId() }))).toMatch(/Card does not exist/);

    // Test nights are not kept as history, but Seen/Asked tracking is (no link to the night).
    await M.Night!.deleteOne({ _id: testNight._id });
    expect(await M.Seen!.countDocuments()).toBe(1);
    expect(await M.Asked!.countDocuments()).toBe(2);
  });
});
