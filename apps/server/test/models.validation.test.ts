import mongoose, { type Connection, type Model } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { hashDeviceToken } from '../src/modules/night/schemas/device-session.schema';

/** Pure schema validation — no database connection needed. */
let conn: Connection;
let M: Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(() => {
  conn = registerModels(mongoose.createConnection());
  M = conn.models as typeof M;
});

async function errorsOf(doc: mongoose.Document): Promise<string[]> {
  try {
    await doc.validate();
    return [];
  } catch (error) {
    return Object.keys((error as mongoose.Error.ValidationError).errors ?? {});
  }
}

const webp = (bytes = 32) => {
  const b = Buffer.alloc(bytes);
  b.write('RIFF', 0, 'ascii');
  b.write('WEBP', 8, 'ascii');
  return b;
};
const oid = () => new mongoose.Types.ObjectId();

describe('Player', () => {
  it('accepts a synthetic player with defaults', async () => {
    const p = new M.Player!({ names: { en: ' Tester ' }, color: '#AABBCC', pronoun: 'she' });
    expect(await errorsOf(p)).toEqual([]);
    expect(p.names.en).toBe('Tester');
    expect(p.active).toBe(true);
    expect(p.isAdmin).toBe(false);
  });
  it('requires English name, valid colour and he/she', async () => {
    const errs = await errorsOf(new M.Player!({ names: { ar: 'x' }, color: 'red', pronoun: 'they' }));
    expect(errs).toEqual(expect.arrayContaining(['names.en', 'color', 'pronoun']));
  });

  it('normalizes empty or whitespace-only Arabic/Armenian names to null', async () => {
    for (const blank of ['', '   ', '\t \n', null, undefined]) {
      const p = new M.Player!({ names: { en: 'Tester', ar: blank, hy: blank }, color: '#AABBCC', pronoun: 'he' });
      expect(await errorsOf(p)).toEqual([]);
      expect(p.names.ar).toBeNull();
      expect(p.names.hy).toBeNull();
    }
    const omitted = new M.Player!({ names: { en: 'Tester' }, color: '#AABBCC', pronoun: 'she' });
    expect(omitted.names.ar).toBeNull();
    expect(omitted.names.hy).toBeNull();
  });

  it('keeps real Arabic/Armenian names, trimmed', async () => {
    const p = new M.Player!({ names: { en: 'Tester', ar: '  مختبر ألف  ', hy: ' Փորձարկող Ա ' }, color: '#AABBCC', pronoun: 'he' });
    expect(await errorsOf(p)).toEqual([]);
    expect(p.names.ar).toBe('مختبر ألف');
    expect(p.names.hy).toBe('Փորձարկող Ա');
  });

  it('normalizes valid hex colours to uppercase and still rejects invalid ones', async () => {
    for (const [input, stored] of [['#aabbcc', '#AABBCC'], ['#e8302e', '#E8302E'], ['#0f6B47', '#0F6B47'], ['#FFC94A', '#FFC94A']]) {
      const p = new M.Player!({ names: { en: 'Tester' }, color: input, pronoun: 'he' });
      expect(await errorsOf(p)).toEqual([]);
      expect(p.color).toBe(stored);
    }
    for (const bad of ['#abc', 'red', 'aabbcc', '#aabbccdd', '#ggg000', '']) {
      expect(await errorsOf(new M.Player!({ names: { en: 'Tester' }, color: bad, pronoun: 'he' }))).toContain('color');
    }
  });

  it('keeps the existing name limits and required fields', async () => {
    const tooLong = 'x'.repeat(61);
    const errs = await errorsOf(new M.Player!({ names: { en: tooLong, ar: tooLong, hy: tooLong }, color: '#AABBCC', pronoun: 'he' }));
    expect(errs).toEqual(expect.arrayContaining(['names.en', 'names.ar', 'names.hy']));
    expect(await errorsOf(new M.Player!({ names: { en: 'x'.repeat(60), ar: 'x'.repeat(60) }, color: '#AABBCC', pronoun: 'he' }))).toEqual([]);
    expect(await errorsOf(new M.Player!({ names: { en: '   ' }, color: '#AABBCC', pronoun: 'he' }))).toContain('names.en');
    expect(await errorsOf(new M.Player!({ names: { en: 'T' } }))).toEqual(expect.arrayContaining(['color', 'pronoun']));
  });
});

describe('Night', () => {
  it('validates winners vs cancelled and unique players', async () => {
    const a = oid();
    const night = new M.Night!({
      isTest: false,
      players: [a, a],
      gamesPlayed: [
        { game: oid(), gameKey: 'cah', winners: [] },
        { game: oid(), gameKey: 'herd', winners: [a], cancelled: true },
      ],
    });
    const errs = await errorsOf(night);
    expect(errs).toEqual(expect.arrayContaining(['players', 'gamesPlayed.0.winners', 'gamesPlayed.1.winners']));
  });
  it('accepts a normal night', async () => {
    const a = oid();
    const night = new M.Night!({ isTest: true, players: [a], gamesPlayed: [{ game: oid(), gameKey: 'wavelength', winners: [a], teamName: 'Team Test' }] });
    expect(await errorsOf(night)).toEqual([]);
    expect(night.status).toBe('open');
  });
  it('ended night needs endedAt; rotationIndex must be a non-negative integer', async () => {
    expect(await errorsOf(new M.Night!({ isTest: false, status: 'ended' }))).toContain('endedAt');
    expect(await errorsOf(new M.Night!({ isTest: false, rotationIndex: 1.5 }))).toContain('rotationIndex');
    expect(await errorsOf(new M.Night!({ isTest: false, rotationIndex: -1 }))).toContain('rotationIndex');
  });
});

describe('Photo', () => {
  it('accepts a WebP within the size limit and hides data from queries', async () => {
    const data = webp();
    expect(await errorsOf(new M.Photo!({ data, kind: 'meme', width: 1600, height: 1200, size: data.length }))).toEqual([]);
    expect((M.Photo!.schema.path('data') as unknown as { options: { select: boolean } }).options.select).toBe(false);
  });
  it('rejects non-WebP data, wrong size and oversize widths', async () => {
    const errs = await errorsOf(new M.Photo!({ data: Buffer.from('not an image'), kind: 'avatar', width: 1024, height: 10, size: 3 }));
    expect(errs).toEqual(expect.arrayContaining(['data', 'size', 'width']));
  });
});

describe('Pack', () => {
  it('card packs need a language; photo packs are meme-only without language; no Hues packs', async () => {
    expect(await errorsOf(new M.Pack!({ game: 'cah', style: 'Test', name: 'CAH - English - Test', language: 'en' }))).toEqual([]);
    expect(await errorsOf(new M.Pack!({ game: 'meme', kind: 'photos', style: 'General', name: 'Meme photos - Test' }))).toEqual([]);
    expect(await errorsOf(new M.Pack!({ game: 'cah', style: 'Test', name: 'x' }))).toContain('language');
    expect(await errorsOf(new M.Pack!({ game: 'cah', kind: 'photos', style: 'T', name: 'y' }))).toContain('kind');
    expect(await errorsOf(new M.Pack!({ game: 'meme', kind: 'photos', language: 'en', style: 'T', name: 'z' }))).toContain('language');
    expect(await errorsOf(new M.Pack!({ game: 'hues', language: 'en', style: 'T', name: 'h' }))).toContain('game');
  });
});

describe('Card', () => {
  it('computes CAH pick from blanks', async () => {
    const card = new M.Card!({ cardId: 'XT-B009', pack: oid(), game: 'cah', cardType: 'black', text: '___ vs ___', tone: 'general' });
    expect(await errorsOf(card)).toEqual([]);
    expect(card.pick).toBe(2);
  });
  it('rejects bad IDs and type/field mismatches', async () => {
    const errs = await errorsOf(new M.Card!({ cardId: 'bad id', pack: oid(), game: 'fishy', cardType: 'question', text: 'Q' }));
    expect(errs).toEqual(expect.arrayContaining(['cardId', 'answer']));
  });
});

describe('DeviceSession / LiveState', () => {
  it('stores only token hashes', async () => {
    const hash = hashDeviceToken('synthetic-token');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await errorsOf(new M.DeviceSession!({ tokenHash: hash, player: oid(), night: oid() }))).toEqual([]);
    expect(await errorsOf(new M.DeviceSession!({ tokenHash: 'raw-token', player: oid(), night: oid() }))).toContain('tokenHash');
  });
  it('LiveState is a single keyed document holding engine state', async () => {
    const live = new M.LiveState!({ night: oid(), version: 0, state: { phase: 'lobby' } });
    expect(await errorsOf(live)).toEqual([]);
    expect(live.key).toBe('current');
    expect(await errorsOf(new M.LiveState!({ key: 'other', night: oid(), version: 0, state: {} }))).toContain('key');
  });
});
