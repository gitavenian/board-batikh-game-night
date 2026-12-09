import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Connection } from 'mongoose';
import { AppConfigService } from '../../config/app-config.service';
import { createBackup, verifyBackupCurrent, type BackupManifest } from '../../database/backup';
import { AdminRefusal, BACKUP_ID, resolveBackupRoot } from './admin-common';

const pad = (n: number) => String(n).padStart(2, '0');

function manifestDate(path: string): string | null {
  try {
    return (JSON.parse(readFileSync(path, 'utf8')) as BackupManifest).createdAt ?? null;
  } catch {
    return null;
  }
}

/**
 * Verified backups made from /admin right before a destructive operation (player deletion, history
 * resets, imports). A backup is a full copy of the connected database into a NEW folder outside the
 * repo; operations then require it to be CURRENT for the collections they touch — which also stops
 * an operation whose data changed after the preview (stale-preview protection).
 */
@Injectable()
export class AdminBackupService {
  private readonly root: string | null;
  readonly problem: string | null;

  constructor(
    @InjectConnection() private readonly connection: Connection,
    config: AppConfigService,
  ) {
    const r = resolveBackupRoot(config.get('ADMIN_BACKUP_ROOT'));
    this.root = r.root;
    this.problem = r.problem;
  }

  get database(): string {
    return this.connection.db!.databaseName;
  }

  /** Where backups go (shown in /admin so the owner knows). */
  get location(): string | null {
    return this.root;
  }

  async create(purpose: string): Promise<{ id: string; createdAt: string; collections: number; verified: boolean }> {
    if (!this.root) throw new AdminRefusal('backupUnavailable', this.problem ?? 'Backup folder not configured');
    const now = new Date();
    const slug = purpose.toLowerCase().replace(/[^a-z-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'admin';
    const id = `admin-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${String(now.getMilliseconds()).padStart(3, '0')}-${slug}`;
    mkdirSync(this.root, { recursive: true });
    const dir = join(this.root, id);
    if (existsSync(dir)) throw new AdminRefusal('backupExists', 'A backup was just made — wait a second and try again');
    const result = await createBackup(this.connection, dir);
    if (!result.verified) throw new AdminRefusal('backupNotVerified', 'The backup could not be verified — nothing was changed');
    return { id, createdAt: result.manifest.createdAt, collections: Object.keys(result.manifest.collections).length, verified: true };
  }

  /** Throws unless backup `id` exists, belongs to this database and equals the live data for these collections. */
  async requireCurrent(id: string | undefined, collections: readonly string[]): Promise<void> {
    if (!this.root) throw new AdminRefusal('backupUnavailable', this.problem ?? 'Backup folder not configured');
    if (!id || !BACKUP_ID.test(id)) throw new AdminRefusal('backupRequired', 'Make a verified backup first');
    const check = await verifyBackupCurrent(this.connection, join(this.root, id), collections);
    if (!check.ok) throw new AdminRefusal('backupNotCurrent', `Backup check failed: ${check.reason}. Preview again and make a new backup.`);
  }

  /**
   * Backup folders that contain this database's players (for the read-only name comparison):
   * admin backups and the owner's earlier verified backups in the same backup folder.
   */
  listWithPlayers(): { id: string; createdAt: string | null }[] {
    if (!this.root || !existsSync(this.root)) return [];
    const out: { id: string; createdAt: string | null }[] = [];
    for (const entry of readdirSync(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[\w.-]{1,80}$/.test(entry.name)) continue;
      const base = join(this.root, entry.name, this.database);
      if (!existsSync(join(base, 'players.ejson'))) continue;
      out.push({ id: entry.name, createdAt: manifestDate(join(base, 'manifest.json')) });
    }
    return out.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  }

  /** Raw players file of a listed backup (validated folder name; never a free path). */
  readPlayers(id: string): string {
    if (!this.listWithPlayers().some((b) => b.id === id)) throw new AdminRefusal('unknownBackup', 'That backup was not found');
    return readFileSync(join(this.root!, id, this.database, 'players.ejson'), 'utf8');
  }
}
