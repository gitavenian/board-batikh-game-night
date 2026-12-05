/**
 * Shared database access for developer scripts:
 *   1. load apps/server/.env (absolute path) and validate it,
 *   2. resolve the target database (synthetic / real / test) and refuse disallowed kinds
 *      BEFORE connecting,
 *   3. connect with autoIndex/autoCreate off,
 *   4. verify the ACTUAL connected database before handing the connection to the script.
 * Logs never contain credentials or query options.
 */
import mongoose, { type Connection } from 'mongoose';
import { assertConnectedTo, describeMongoServer, describeTarget, type DatabaseKind, type DatabaseTarget } from '../src/config/database-target';
import { validateEnv } from '../src/config/env.schema';
import { loadLocalEnv } from './load-env';

/** Throws unless the resolved target is one of the allowed kinds. Pure — no connection. */
export function assertAllowedKind(target: DatabaseTarget, allowed: readonly DatabaseKind[], purpose: string): void {
  if (!allowed.includes(target.kind)) {
    throw new Error(`${purpose} refuses the ${target.kind.toUpperCase()} database "${target.dbName}" (allowed: ${allowed.join(', ')})`);
  }
}

export async function connectTarget(options: {
  allow: readonly DatabaseKind[];
  purpose: string;
}): Promise<{ conn: Connection; target: DatabaseTarget }> {
  loadLocalEnv();
  const env = validateEnv(process.env);
  const target: DatabaseTarget = { kind: env.DATABASE_KIND, dbName: env.MONGODB_DB };
  assertAllowedKind(target, options.allow, options.purpose); // before any connection
  console.log(`${options.purpose}: DATA ${describeTarget(target)} (server ${describeMongoServer(env.MONGODB_URI)})`);
  const conn = await mongoose
    .createConnection(env.MONGODB_URI, { dbName: target.dbName, serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false })
    .asPromise();
  try {
    assertConnectedTo(conn.db?.databaseName, target); // before any read/write
  } catch (error) {
    await conn.close();
    throw error;
  }
  return { conn, target };
}
