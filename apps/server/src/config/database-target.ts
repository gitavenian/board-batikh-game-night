/**
 * Which MongoDB database Board Batikh may use — decided BEFORE connecting, verified AFTER.
 *
 *   DATA_SET=synthetic (default)  → board_batikh_dev   made-up development data
 *   DATA_SET=real                 → board_batikh       real players, avatars, content, history
 *   automated tests               → board_batikh_test_<random>, allocated by the test helper
 *                                   and passed in MONGODB_TEST_DB
 *
 * DATA_SET is independent from NODE_ENV (code behaviour) and NIGHT_MODE (laptop/cloud).
 * MONGODB_URI is the server address (local or Atlas). If it also names a database, that name must
 * match the expected one — conflicting or unrelated names are rejected.
 */

export const DATA_SETS = ['synthetic', 'real'] as const;
export type DataSet = (typeof DATA_SETS)[number];
export type DatabaseKind = DataSet | 'test';

export const SYNTHETIC_DB = 'board_batikh_dev';
export const REAL_DB = 'board_batikh';
/** Temporary automated-test databases, e.g. board_batikh_test_3f9a1c2b. */
export const TEST_DB_PATTERN = /^board_batikh_test_[a-z0-9]{4,32}$/;

export interface DatabaseTarget {
  kind: DatabaseKind;
  dbName: string;
}

export interface ParsedMongoUri {
  scheme: 'mongodb' | 'mongodb+srv';
  hasCredentials: boolean;
  /** Host list exactly as written (may be several, comma-separated). */
  hosts: string;
  /** Database named in the URI path, or null when the URI is just the server address. */
  dbName: string | null;
}

/** Splits a MongoDB URI without ever returning the credentials. Works for local and Atlas URIs. */
export function parseMongoUri(uri: string): ParsedMongoUri {
  const match = /^(mongodb(?:\+srv)?):\/\/(?:([^@/?]*)@)?([^/?]+)(?:\/([^?]*))?(?:\?.*)?$/.exec(uri.trim());
  if (!match) throw new Error('MONGODB_URI is not a valid mongodb:// or mongodb+srv:// address');
  const rawDb = match[4] ?? '';
  let dbName: string | null = null;
  if (rawDb !== '') {
    try {
      dbName = decodeURIComponent(rawDb);
    } catch {
      throw new Error('MONGODB_URI has an invalid database name');
    }
  }
  return { scheme: match[1] as ParsedMongoUri['scheme'], hasCredentials: match[2] !== undefined, hosts: match[3]!, dbName };
}

/** Safe to log: scheme + hosts only. Credentials are masked and query options (which may hold secrets) dropped. */
export function describeMongoServer(uri: string): string {
  try {
    const p = parseMongoUri(uri);
    return `${p.scheme}://${p.hasCredentials ? '***@' : ''}${p.hosts}`;
  } catch {
    return '(invalid MongoDB address)';
  }
}

export interface ResolveInput {
  NODE_ENV: string;
  DATA_SET: DataSet;
  MONGODB_URI: string;
  /** Set only by the automated-test helper. */
  MONGODB_TEST_DB?: string | undefined;
  /** Set by Vitest while tests run. */
  VITEST?: string | undefined;
}

/** Decides the database or throws with a readable reason. Pure — no connection is made. */
export function resolveDatabaseTarget(input: ResolveInput): DatabaseTarget {
  const uriDb = parseMongoUri(input.MONGODB_URI).dbName;
  const runningTests = input.NODE_ENV === 'test' || !!input.VITEST;
  const testDb = input.MONGODB_TEST_DB?.trim() || undefined;

  if (testDb !== undefined || runningTests) {
    if (testDb === undefined) {
      throw new Error('Automated tests must use an allocated board_batikh_test_* database (MONGODB_TEST_DB is not set)');
    }
    if (!TEST_DB_PATTERN.test(testDb)) {
      throw new Error(`MONGODB_TEST_DB "${testDb}" is not a board_batikh_test_* database`);
    }
    if (uriDb !== null && uriDb !== testDb) {
      throw new Error(`MONGODB_URI names database "${uriDb}", which conflicts with the test database "${testDb}"`);
    }
    return { kind: 'test', dbName: testDb };
  }

  const dbName = input.DATA_SET === 'real' ? REAL_DB : SYNTHETIC_DB;
  if (uriDb !== null && uriDb !== dbName) {
    const known = uriDb === REAL_DB || uriDb === SYNTHETIC_DB || TEST_DB_PATTERN.test(uriDb);
    throw new Error(
      known
        ? `MONGODB_URI names database "${uriDb}", which conflicts with DATA_SET=${input.DATA_SET} (expects "${dbName}"). ` +
            'Put only the server address in MONGODB_URI and choose the data with DATA_SET.'
        : `MONGODB_URI names database "${uriDb}", which is not a Board Batikh database ` +
            `(allowed: ${SYNTHETIC_DB}, ${REAL_DB}, board_batikh_test_*).`,
    );
  }
  return { kind: input.DATA_SET, dbName };
}

/** Throws unless the connection is really using the expected database. Call before any write. */
export function assertConnectedTo(actualDbName: string | undefined, target: DatabaseTarget): void {
  if (actualDbName !== target.dbName) {
    throw new Error(`Connected to database "${actualDbName ?? '(none)'}" but expected "${target.dbName}" — refusing to continue`);
  }
}

export function describeTarget(target: DatabaseTarget): string {
  return `${target.kind.toUpperCase()} → ${target.dbName}`;
}
