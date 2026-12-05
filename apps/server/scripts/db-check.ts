/**
 * Verifies the local MongoDB connection using the validated server environment.
 * Read-only: connects, pings, prints server version, disconnects.
 */
import { loadLocalEnv } from './load-env';
import mongoose from 'mongoose';
import { redactMongoUri, validateEnv } from '../src/config/env.schema';

async function main(): Promise<void> {
  loadLocalEnv();
  const env = validateEnv(process.env);
  console.log(`Connecting to ${redactMongoUri(env.MONGODB_URI)} ...`);
  const connection = await mongoose.createConnection(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 }).asPromise();
  try {
    const admin = connection.db!.admin();
    await admin.ping();
    const info = await admin.serverInfo();
    console.log(`OK — MongoDB ${info.version} reachable, database "${connection.name}".`);
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  console.error(`MongoDB check FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
