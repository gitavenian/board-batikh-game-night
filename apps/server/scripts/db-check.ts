/**
 * pnpm db:check — read-only: connects to the selected Board Batikh database, pings, prints version.
 */
import { connectTarget } from './connect-target';

async function main(): Promise<void> {
  const { conn, target } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: 'db:check' });
  try {
    const admin = conn.db!.admin();
    await admin.ping();
    const info = await admin.serverInfo();
    console.log(`OK — MongoDB ${info.version} reachable, database "${target.dbName}".`);
  } finally {
    await conn.close();
  }
}

main().catch((error: unknown) => {
  console.error(`MongoDB check FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
