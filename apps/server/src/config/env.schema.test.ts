import { describe, expect, it } from 'vitest';
import { redactMongoUri, validateEnv } from './env.schema';

describe('validateEnv', () => {
  it('applies safe localhost defaults', () => {
    const env = validateEnv({});
    expect(env.SERVER_HOST).toBe('127.0.0.1');
    expect(env.SERVER_PORT).toBe(4000);
    expect(env.NIGHT_MODE).toBe('laptop');
    expect(env.WEB_ORIGINS).toEqual(['http://localhost:3000']);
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
