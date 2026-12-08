/**
 * pnpm db:backup <folder>  (pnpm db:backup:real <folder>)
 * Writes a VERIFIED backup of the selected Board Batikh database into <folder>/<database> (EJSON per
 * collection + indexes + manifest with SHA-256). Read-only on the database; never overwrites a folder.
 * Keep backups outside the repository. Prints counts only.
 */
import { createBackup } from '../src/database/backup';
import { connectTarget } from './connect-target';

async function main(): Promise<void> {
  const dir = process.argv[2];
  if (!dir || dir.startsWith('--')) throw new Error('usage: pnpm db:backup <folder outside the repository>');
  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: 'db:backup' });
  try {
    const { path, manifest, verified } = await createBackup(conn, dir);
    const counts = Object.entries(manifest.collections).map(([k, v]) => `${k} ${v.count}`).join(' · ');
    console.log(`Backup written to ${path}: ${counts}`);
    console.log(verified ? 'VERIFIED — files match the manifest and the live database.' : 'NOT VERIFIED — do not rely on this backup.');
    if (!verified) process.exitCode = 1;
  } finally {
    await conn.close();
  }
}
main().catch((e: unknown) => {
  console.error(`db:backup FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
