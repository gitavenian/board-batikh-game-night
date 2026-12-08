/**
 * Protected Sounds Fishy Seen admin operations (laptop only; preview by default, counts only).
 *
 *   pnpm seen:admin reset-others                     → READ-ONLY preview of the selective reset
 *   pnpm seen:admin reset-others --apply --confirm <database> --backup <folder> \
 *        --protected <admin player id> --fingerprint <from the preview>
 *   pnpm seen:admin mark-known [CARD-ID …]            → READ-ONLY preview (default: all questions)
 *   pnpm seen:admin mark-known [CARD-ID …] --apply --confirm <database> --protected <id> --fingerprint <fp>
 *
 * The protected player is the single designated admin player (permanent database id). Nothing runs
 * automatically; an apply needs the preview's identity + fingerprint (fails if anything changed).
 */
import { registerModels } from '../src/database/models';
import { SeenAdminService } from '../src/modules/selection/seen-admin.service';
import { connectTarget } from './connect-target';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== 'reset-others' && command !== 'mark-known') throw new Error('usage: pnpm seen:admin reset-others|mark-known [...]');
  const apply = rest.includes('--apply');
  const ids = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));
  const { conn } = await connectTarget({ allow: ['synthetic', 'real', 'test'], purpose: `seen:admin ${command}` });
  try {
    registerModels(conn);
    const service = new SeenAdminService(conn, conn.models.Seen as never, conn.models.Player as never, conn.models.Night as never, conn.models.Card as never);
    if (command === 'reset-others') {
      if (!apply) {
        const p = await service.previewSelectiveReset();
        console.log(`PREVIEW (read-only): keep ${p.keep} admin-player record(s) · remove ${p.remove} record(s) of ${p.affectedPlayers} other player(s) · blockers: ${p.blockers.join(', ') || 'none'}`);
        if (p.protectedPlayer) console.log(`protected admin player id: ${p.protectedPlayer}\nfingerprint: ${p.fingerprint}`);
        return;
      }
      const r = await service.applySelectiveReset({ expectedProtectedPlayer: arg('--protected') ?? '', fingerprint: arg('--fingerprint') ?? '', backupDir: arg('--backup') ?? '', confirmDatabase: arg('--confirm') ?? '' });
      console.log(`APPLIED: removed ${r.removed} · kept ${r.kept} admin-player record(s)`);
    } else {
      const cardIds = ids.length ? ids : undefined;
      if (!apply) {
        const p = await service.previewMarkKnown(cardIds);
        console.log(`PREVIEW (read-only): questions ${p.questions} · would add ${p.toAdd} · unknown IDs ${p.unknownIds} · blockers: ${p.blockers.join(', ') || 'none'}`);
        if (p.protectedPlayer) console.log(`protected admin player id: ${p.protectedPlayer}\nfingerprint: ${p.fingerprint}`);
        return;
      }
      const r = await service.applyMarkKnown({ cardIds, expectedProtectedPlayer: arg('--protected') ?? '', fingerprint: arg('--fingerprint') ?? '', confirmDatabase: arg('--confirm') ?? '' });
      console.log(`APPLIED: added ${r.added} Seen record(s) for the admin player`);
    }
  } finally {
    await conn.close();
  }
}
main().catch((e: unknown) => {
  console.error(`seen:admin FAILED: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
