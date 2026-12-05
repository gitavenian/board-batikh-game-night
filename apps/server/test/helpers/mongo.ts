import { randomBytes } from 'node:crypto';
import mongoose, { type Connection } from 'mongoose';
import { parseMongoUri, TEST_DB_PATTERN } from '../../src/config/database-target';

/**
 * Automated tests only ever use temporary databases that THIS helper allocated in this run:
 * board_batikh_test_<random>. Never the dev (board_batikh_dev) or real (board_batikh) database.
 * Cleanup refuses anything that wasn't allocated here, doesn't match the pattern, or whose live
 * connection points somewhere else.
 */

/** MongoDB server address for tests (no database name allowed in it). */
export const TEST_SERVER_URI = (() => {
  const base = (process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017').replace(/\/+$/, '');
  if (parseMongoUri(base).dbName !== null) {
    throw new Error('MONGODB_TEST_URI must be a server address only (no database name)');
  }
  return base;
})();

const allocated = new Set<string>();

/** Allocates a new, unique temporary test database name (nothing is created yet). */
export function allocateTestDbName(): string {
  const name = `board_batikh_test_${randomBytes(4).toString('hex')}`;
  allocated.add(name);
  return name;
}

let cachedAvailability: boolean | undefined;

export async function isMongoAvailable(): Promise<boolean> {
  if (cachedAvailability !== undefined) return cachedAvailability;
  try {
    const conn = await mongoose.createConnection(TEST_SERVER_URI, { dbName: 'admin', serverSelectionTimeoutMS: 1500 }).asPromise();
    await conn.close();
    cachedAvailability = true;
  } catch {
    cachedAvailability = false;
  }
  return cachedAvailability;
}

/** Opens a connection to a freshly allocated test database and verifies the live database name. */
export async function openTestConnection(
  options: { autoIndex?: boolean; autoCreate?: boolean } = {},
): Promise<Connection> {
  const name = allocateTestDbName();
  const conn = await mongoose.createConnection(TEST_SERVER_URI, { dbName: name, serverSelectionTimeoutMS: 3000, ...options }).asPromise();
  if (conn.db?.databaseName !== name) {
    await conn.close();
    throw new Error(`test connection opened "${conn.db?.databaseName}" instead of "${name}"`);
  }
  return conn;
}

/** Throws unless `name` is a test database allocated by this helper in this run. */
export function assertDroppable(name: string | undefined): asserts name is string {
  if (!name || !TEST_DB_PATTERN.test(name) || !allocated.has(name)) {
    throw new Error(`refusing to drop database "${name ?? '(none)'}": not a temporary test database allocated by this run`);
  }
}

/** Drops a temporary test database (after re-checking the LIVE database name) and closes the connection. */
export async function dropAndClose(conn: Connection): Promise<void> {
  assertDroppable(conn.db?.databaseName);
  await conn.dropDatabase();
  await conn.close();
}

/** Drops an allocated test database by name (opens its own verified connection). */
export async function dropTestDatabase(name: string): Promise<void> {
  assertDroppable(name);
  const conn = await mongoose.createConnection(TEST_SERVER_URI, { dbName: name, serverSelectionTimeoutMS: 3000 }).asPromise();
  try {
    assertDroppable(conn.db?.databaseName);
    await conn.dropDatabase();
  } finally {
    await conn.close();
  }
}
