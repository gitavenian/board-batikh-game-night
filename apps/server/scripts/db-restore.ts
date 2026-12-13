/**
 * pnpm db:restore <backupFolder> --target <dbName>                          PREVIEW only (read-only)
 * pnpm db:restore <backupFolder> --target <dbName> --apply --confirm <dbName> restore + verify
 *
 * <backupFolder> is the folder that contains manifest.json (db:backup writes <folder>/<database>).
 * Restores ONLY into a new, empty board_batikh_restore_* (or board_batikh_test_*) database; the real
 * database and board_batikh_dev are always refused. Prints counts only — never document contents.
 * The server address comes from apps/server/.env (MONGODB_URI); DATA_SET=real is refused.
 */
import { describeMongoServer } from '../src/config/database-target';
import { validateEnv } from '../src/config/env.schema';
import { inspectBackup, restoreBackup, restoreTargetRefusal, type BackupSummary } from '../src/database/restore';
import { loadLocalEnv } from './load-env';

const USAGE = 'usage: pnpm db:restore <backupFolder> --target <dbName> [--apply --confirm <dbName>]';

function parseArgs(argv: string[]): { dir: string; target: string; apply: boolean; confirm?: string } {
  const [dir, ...rest] = argv;
  if (!dir || dir.startsWith('--')) throw new Error(USAGE);
  let target: string | undefined;
  let confirm: string | undefined;
  let apply = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--target') target = rest[++i];
    else if (a === '--confirm') confirm = rest[++i];
    else if (a === '--apply') apply = true;
    else throw new Error(`unknown argument "${a}" — ${USAGE}`);
  }
  if (!target || target.startsWith('--')) throw new Error(USAGE);
  return { dir, target, apply, confirm };
}

function printSummary(s: BackupSummary): void {
  console.log(`Backup of "${s.sourceDatabase}" created ${s.createdAt}`);
  for (const c of s.collections) console.log(`  ${c.name.padEnd(20)} ${String(c.count).padStart(6)} docs  ${c.indexes} indexes  ${c.bytes} bytes`);
  console.log(`Total: ${s.collections.length} collections · ${s.totalDocuments} documents · ${s.totalBytes} bytes · ${s.photoCount} photos`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const refusal = restoreTargetRefusal(args.target);
  if (refusal) throw new Error(refusal);

  const inspected = inspectBackup(args.dir);
  if (!inspected.ok) throw new Error(`backup failed inspection:\n  - ${inspected.problems.join('\n  - ')}`);
  console.log('Backup INSPECTED — every file matches the manifest (SHA-256, counts, index names).');
  printSummary(inspected.summary);

  if (!args.apply) {
    console.log(`PREVIEW only — nothing written. To restore into "${args.target}" add: --apply --confirm ${args.target}`);
    return;
  }
  if (args.confirm !== args.target) throw new Error('--confirm must repeat the target database name exactly — nothing written');

  loadLocalEnv();
  const env = validateEnv(process.env);
  if (env.DATABASE_KIND === 'real') throw new Error('db:restore refuses to run with DATA_SET=real in this version — nothing written');
  console.log(`db:restore: target ${args.target} (server ${describeMongoServer(env.MONGODB_URI)})`);

  const result = await restoreBackup({ dir: args.dir, targetDbName: args.target, uri: env.MONGODB_URI });
  if (result.ok) {
    for (const c of result.verification.collections) {
      console.log(`  ${c.name.padEnd(20)} ${String(c.count).padStart(6)}/${c.expectedCount}  sha256 ${c.sha256Match ? 'OK' : 'MISMATCH'}  indexes ${c.indexesMatch ? 'OK' : 'MISMATCH'}`);
    }
    console.log(`RESTORED and VERIFIED into "${result.targetDbName}" — collection set, counts, canonical SHA-256 and indexes all match the backup.`);
    return;
  }
  if (result.refused) {
    throw new Error(`${result.reason}${result.problems ? `\n  - ${result.problems.join('\n  - ')}` : ''}`);
  }
  if (result.verification) {
    for (const c of result.verification.collections) {
      console.log(`  ${c.name.padEnd(20)} ${String(c.count).padStart(6)}/${c.expectedCount}  sha256 ${c.sha256Match ? 'OK' : 'MISMATCH'}  indexes ${c.indexesMatch ? 'OK' : 'MISMATCH'}`);
    }
  }
  throw new Error(
    `restore failed during ${result.stage}: ${result.reason}. ` +
      (result.targetDropped ? `The new target database "${args.target}" was DROPPED again.` : `WARNING: could not confirm that "${args.target}" was dropped — check it manually.`),
  );
}

main().catch((e: unknown) => {
  console.error(`db:restore FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
