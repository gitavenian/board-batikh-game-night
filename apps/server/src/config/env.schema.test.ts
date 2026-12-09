import { describe, expect, it } from 'vitest';
import { redactMongoUri, validateEnv } from './env.schema';

describe('validateEnv', () => {
  it('applies safe localhost defaults', () => {
    const env = validateEnv({});
    expect(env.SERVER_HOST).toBe('127.0.0.1');
    expect(env.SERVER_PORT).toBe(4000);
    expect(env.NIGHT_MODE).toBe('laptop');
    expect(env.WEB_ORIGINS).toEqual(['http://localhost:3000']);
    expect(env.MONGODB_URI).toBe('mongodb://127.0.0.1:27017');
    expect(env.DATA_SET).toBe('synthetic');
    expect(env.MONGODB_DB).toBe('board_batikh_dev');
    expect(env.DATABASE_KIND).toBe('synthetic');
  });

  it('rejects unsafe database selections', () => {
    expect(() => validateEnv({ DATA_SET: 'real', MONGODB_URI: 'mongodb://127.0.0.1:27017/board_batikh_dev' })).toThrow(/conflicts/);
    expect(() => validateEnv({ MONGODB_URI: 'mongodb://127.0.0.1:27017/jewellery' })).toThrow(/not a Board Batikh database/);
    expect(() => validateEnv({ DATA_SET: 'production' })).toThrow(/DATA_SET/);
    expect(() => validateEnv({ NODE_ENV: 'test' })).toThrow(/Automated tests must use/);
  });

  it('parses comma-separated origins and numeric port', () => {
    const env = validateEnv({ WEB_ORIGINS: 'http://a:3000, http://b:3000', SERVER_PORT: '4100' });
    expect(env.WEB_ORIGINS).toEqual(['http://a:3000', 'http://b:3000']);
    expect(env.SERVER_PORT).toBe(4100);
  });

  it('rejects invalid values with a readable message', () => {
    expect(() => validateEnv({ MONGODB_URI: 'http://nope' })).toThrow(/MONGODB_URI/);
    expect(() => validateEnv({ NIGHT_MODE: 'moon' })).toThrow(/NIGHT_MODE/);
    expect(() => validateEnv({ SERVER_PORT: '70000' })).toThrow(/SERVER_PORT/);
  });

  it('redacts credentials from Mongo URIs', () => {
    expect(redactMongoUri('mongodb+srv://user:secret@cluster.example/db')).toBe('mongodb+srv://***@cluster.example/db');
    expect(redactMongoUri('mongodb://127.0.0.1:27017/x')).toBe('mongodb://127.0.0.1:27017/x');
  });
});

describe('PHONE_WEB_URL (LAN testing)', () => {
  it('is off by default', () => {
    expect(validateEnv({}).PHONE_WEB_ORIGIN).toBeNull();
  });
  it('accepts a private Wi-Fi address that is also an allowed origin', () => {
    const env = validateEnv({ WEB_ORIGINS: 'http://localhost:3000,http://192.168.1.20:3000', PHONE_WEB_URL: 'http://192.168.1.20:3000/' });
    expect(env.PHONE_WEB_ORIGIN).toBe('http://192.168.1.20:3000');
  });
  it('refuses public addresses, unlisted origins and junk', () => {
    expect(() => validateEnv({ WEB_ORIGINS: 'http://localhost:3000,http://8.8.8.8:3000', PHONE_WEB_URL: 'http://8.8.8.8:3000' })).toThrow(/private Wi-Fi/);
    expect(() => validateEnv({ PHONE_WEB_URL: 'http://192.168.1.20:3000' })).toThrow(/WEB_ORIGINS/);
    expect(() => validateEnv({ PHONE_WEB_URL: 'not a url' })).toThrow(/full URL/);
  });
});

describe('BB_SYNTHETIC_GAMES (Milestone 3 test game)', () => {
  it('is off by default and refused with real data', () => {
    expect(validateEnv({}).BB_SYNTHETIC_GAMES).toBe('0');
    expect(validateEnv({ BB_SYNTHETIC_GAMES: '1' }).BB_SYNTHETIC_GAMES).toBe('1');
    expect(() => validateEnv({ BB_SYNTHETIC_GAMES: '1', DATA_SET: 'real' })).toThrow(/synthetic/);
    expect(() => validateEnv({ BB_SYNTHETIC_GAMES: '1', NODE_ENV: 'production' })).toThrow(/synthetic/);
  });
});
