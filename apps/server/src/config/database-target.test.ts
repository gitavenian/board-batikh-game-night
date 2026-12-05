import { describe, expect, it } from 'vitest';
import { assertConnectedTo, describeMongoServer, parseMongoUri, resolveDatabaseTarget, type ResolveInput } from './database-target';

const base: ResolveInput = { NODE_ENV: 'development', DATA_SET: 'synthetic', MONGODB_URI: 'mongodb://127.0.0.1:27017' };
const resolve = (over: Partial<ResolveInput>) => resolveDatabaseTarget({ ...base, ...over });

describe('resolveDatabaseTarget', () => {
  it('synthetic (default) → board_batikh_dev, real → board_batikh', () => {
    expect(resolve({})).toEqual({ kind: 'synthetic', dbName: 'board_batikh_dev' });
    expect(resolve({ DATA_SET: 'real' })).toEqual({ kind: 'real', dbName: 'board_batikh' });
  });

  it('DATA_SET is independent of NODE_ENV', () => {
    expect(resolve({ NODE_ENV: 'production' }).dbName).toBe('board_batikh_dev');
    expect(resolve({ NODE_ENV: 'production', DATA_SET: 'real' }).dbName).toBe('board_batikh');
  });

  it('accepts a matching database name in the URI (backward compatible)', () => {
    expect(resolve({ MONGODB_URI: 'mongodb://127.0.0.1:27017/board_batikh_dev' }).dbName).toBe('board_batikh_dev');
    expect(resolve({ DATA_SET: 'real', MONGODB_URI: 'mongodb://127.0.0.1:27017/board_batikh' }).dbName).toBe('board_batikh');
  });

  it('rejects conflicting Board Batikh names in the URI', () => {
    expect(() => resolve({ DATA_SET: 'real', MONGODB_URI: 'mongodb://127.0.0.1:27017/board_batikh_dev' })).toThrow(/conflicts with DATA_SET=real/);
    expect(() => resolve({ MONGODB_URI: 'mongodb://127.0.0.1:27017/board_batikh' })).toThrow(/conflicts with DATA_SET=synthetic/);
    expect(() => resolve({ MONGODB_URI: 'mongodb://127.0.0.1:27017/board_batikh_test_abcd1234' })).toThrow(/conflicts/);
  });

  it('rejects unrelated databases', () => {
    for (const name of ['jewellery', 'camp', 'shop_dev', 'Board_Batikh', 'board_batikh_prod']) {
      expect(() => resolve({ MONGODB_URI: `mongodb://127.0.0.1:27017/${name}` })).toThrow(/not a Board Batikh database|conflicts/);
    }
  });

  it('tests must use an allocated board_batikh_test_* database', () => {
    expect(() => resolve({ NODE_ENV: 'test' })).toThrow(/Automated tests must use/);
    expect(() => resolve({ VITEST: 'true', DATA_SET: 'real' })).toThrow(/Automated tests must use/);
    expect(() => resolve({ MONGODB_TEST_DB: 'board_batikh_dev' })).toThrow(/not a board_batikh_test_\* database/);
    expect(() => resolve({ MONGODB_TEST_DB: 'board_batikh' })).toThrow(/not a board_batikh_test_\* database/);
    expect(resolve({ NODE_ENV: 'test', MONGODB_TEST_DB: 'board_batikh_test_abcd1234' })).toEqual({ kind: 'test', dbName: 'board_batikh_test_abcd1234' });
    // a test database always wins over DATA_SET, even in production mode
    expect(resolve({ NODE_ENV: 'production', DATA_SET: 'real', MONGODB_TEST_DB: 'board_batikh_test_abcd1234' }).kind).toBe('test');
    expect(() => resolve({ MONGODB_TEST_DB: 'board_batikh_test_abcd1234', MONGODB_URI: 'mongodb://h/board_batikh' })).toThrow(/conflicts with the test database/);
  });

  it('works with Atlas-style URIs (address only, options, credentials)', () => {
    const atlas = 'mongodb+srv://user:p%40ss@cluster0.abcde.mongodb.net/?retryWrites=true&w=majority';
    expect(resolve({ MONGODB_URI: atlas, DATA_SET: 'real' }).dbName).toBe('board_batikh');
    expect(resolve({ MONGODB_URI: 'mongodb+srv://u:p@cluster0.x.mongodb.net/board_batikh?retryWrites=true', DATA_SET: 'real' }).dbName).toBe('board_batikh');
    expect(() => resolve({ MONGODB_URI: 'mongodb+srv://u:p@cluster0.x.mongodb.net/sample_mflix?retryWrites=true' })).toThrow(/not a Board Batikh/);
  });
});

describe('parseMongoUri / describeMongoServer', () => {
  it('parses without exposing credentials', () => {
    expect(parseMongoUri('mongodb://127.0.0.1:27017')).toEqual({ scheme: 'mongodb', hasCredentials: false, hosts: '127.0.0.1:27017', dbName: null });
    expect(parseMongoUri('mongodb://a:1,b:2/board_batikh?replicaSet=rs').hosts).toBe('a:1,b:2');
    expect(parseMongoUri('mongodb://host/').dbName).toBeNull();
  });
  it('log-safe description masks credentials and drops query options', () => {
    const text = describeMongoServer('mongodb+srv://admin:SuperSecret@cluster0.x.mongodb.net/board_batikh?authSource=admin&appName=Secret');
    expect(text).toBe('mongodb+srv://***@cluster0.x.mongodb.net');
    expect(text).not.toMatch(/SuperSecret|admin:|appName|board_batikh/);
    expect(describeMongoServer('not a uri')).toBe('(invalid MongoDB address)');
  });
  it('rejects malformed URIs', () => {
    expect(() => parseMongoUri('http://example.com')).toThrow(/not a valid/);
  });
});

describe('assertConnectedTo', () => {
  it('passes only when the live database is the expected one', () => {
    expect(() => assertConnectedTo('board_batikh_dev', { kind: 'synthetic', dbName: 'board_batikh_dev' })).not.toThrow();
    expect(() => assertConnectedTo('board_batikh', { kind: 'synthetic', dbName: 'board_batikh_dev' })).toThrow(/refusing to continue/);
    expect(() => assertConnectedTo(undefined, { kind: 'real', dbName: 'board_batikh' })).toThrow(/refusing/);
  });
});
