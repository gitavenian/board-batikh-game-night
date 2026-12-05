import { randomBytes } from 'node:crypto';
import mongoose, { type Connection } from 'mongoose';

/**
 * Tests use a throwaway database on the local MongoDB (never the dev/real database).
 * If MongoDB is not reachable, DB-backed suites are skipped (reported as skipped, not passed).
 */
const BASE_URI = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017';

export function makeTestDbUri(): string {
  return `${BASE_URI.replace(/\/+$/, '')}/board_batikh_test_${randomBytes(4).toString('hex')}`;
}

let cachedAvailability: boolean | undefined;

export async function isMongoAvailable(): Promise<boolean> {
  if (cachedAvailability !== undefined) return cachedAvailability;
  try {
    const conn = await mongoose.createConnection(`${BASE_URI}/admin`, { serverSelectionTimeoutMS: 1500 }).asPromise();
    await conn.close();
    cachedAvailability = true;
  } catch {
    cachedAvailability = false;
  }
  return cachedAvailability;
}

export async function openTestConnection(): Promise<Connection> {
  const uri = makeTestDbUri();
  return mongoose.createConnection(uri, { serverSelectionTimeoutMS: 3000 }).asPromise();
}

export async function dropAndClose(conn: Connection): Promise<void> {
  if (!conn.name.startsWith('board_batikh_test_')) throw new Error(`refusing to drop non-test database ${conn.name}`);
  await conn.dropDatabase();
  await conn.close();
}
