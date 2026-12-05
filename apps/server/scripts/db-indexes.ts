/**
 * pnpm db:indexes — creates MISSING MongoDB indexes required by the schemas.
 *  - Works on the selected Board Batikh database only: synthetic (default), real (pnpm db:indexes:real)
 *    or a test database. The connected database is verified before any index is created.
 *  - Never drops or changes an existing index, never touches documents, never uses syncIndexes.
 *  - Misconfigured indexes are only reported (fixing them needs a manual decision).
 *  - Exit code 0 = every required index is present and correct; 1 = something still needs attention.
 * Run it before starting the server in production mode (NODE_ENV=production), e.g. on a fresh Atlas database.
 */
import { registerModels } from '../src/database/models';
import { createMissingIndexes, formatIndexReport } from '../src/database/index-verification';
import { connectTarget } from './connect-target';

async function main(): Promise<void> {
  // autoIndex/autoCreate off: registering models must not build anything by itself.
  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: 'db:indexes' });
  try {
    registerModels(conn);
    const { created, failed, report } = await createMissingIndexes(conn);
    if (created.length) console.log(`Created ${created.length} index(es):\n${created.map((c) => `  + ${c}`).join('\n')}`);
    else console.log('No missing indexes to create.');
    for (const f of failed) console.error(`  ✗ could not create ${f.index}: ${f.error}`);
    console.log(formatIndexReport(report));
    if (!report.ok || failed.length) {
      console.error('Some indexes still need attention (see above). Nothing was dropped or deleted.');
      process.exitCode = 1;
    } else {
      console.log('OK — all required indexes are present.');
    }
  } finally {
    await conn.close();
  }
}

main().catch((error: unknown) => {
  console.error(`db:indexes FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
