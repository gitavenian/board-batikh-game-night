import { BadRequestException, ConflictException, HttpException, HttpStatus, PayloadTooLargeException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import type { Model } from 'mongoose';
import { z } from 'zod';

/**
 * Shared helpers for the laptop-only /admin API (2026-12-09). Every controller using these is
 * guarded by HostAuthGuard (laptop + host session + Origin/CSRF on writes); nothing here checks auth.
 */

/** Reads a raw upload body (image / workbook) with a hard size limit. Uploads are HTTP-only (design.md). */
export async function readRawBody(req: Readable & { readableEnded?: boolean; headers?: Record<string, unknown> }, maxBytes: number): Promise<Buffer> {
  const declared = Number((req.headers as Record<string, string | undefined> | undefined)?.['content-length'] ?? 0);
  if (declared > maxBytes) throw new PayloadTooLargeException(`File too large (max ${Math.round(maxBytes / 1_000_000)} MB)`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += b.length;
    if (size > maxBytes) throw new PayloadTooLargeException(`File too large (max ${Math.round(maxBytes / 1_000_000)} MB)`);
    chunks.push(b);
  }
  if (!size) throw new BadRequestException('Empty file');
  return Buffer.concat(chunks);
}

/** Validates a JSON body with zod → 400 with readable issues. */
export function parseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new BadRequestException({ message: 'Invalid request', issues: r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`) });
  return r.data;
}

/** A refusal the admin page shows as-is (code + human message), e.g. blocked by an open night. */
export class AdminRefusal extends HttpException {
  constructor(code: string, message: string, status: HttpStatus = HttpStatus.CONFLICT, extra: Record<string, unknown> = {}) {
    super({ code, message, ...extra }, status);
  }
}

export const staleEdit = () => new ConflictException({ code: 'staleEdit', message: 'Someone changed this in the meantime — reload and try again' });

export const fingerprintOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);

/** Strict ObjectId-ish param check (24 hex). */
export const OBJECT_ID = /^[0-9a-f]{24}$/i;
export function assertObjectId(id: string, what = 'id'): string {
  if (!OBJECT_ID.test(id)) throw new BadRequestException(`Invalid ${what}`);
  return id;
}

/**
 * Verified backups for destructive admin operations live OUTSIDE the repository:
 * ADMIN_BACKUP_ROOT, or by default `<parent of the repository>/_backups` (the owner's existing
 * backup folder). Admin backups go into new `admin-<timestamp>-<purpose>` folders; nothing is overwritten.
 */
export function findRepoRoot(start = process.cwd()): string | null {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export function resolveBackupRoot(configured: string | undefined): { root: string | null; problem: string | null } {
  const repo = findRepoRoot();
  const root = configured ? resolve(configured) : repo ? join(dirname(repo), '_backups') : null;
  if (!root) return { root: null, problem: 'Backup folder not configured (set ADMIN_BACKUP_ROOT)' };
  if (repo && (root === repo || root.startsWith(repo + sep))) return { root: null, problem: 'Backup folder must be outside the repository' };
  return { root, problem: null };
}

export const BACKUP_ID = /^admin-\d{8}-\d{9}-[a-z0-9-]{1,40}$/;

/**
 * Seen records per player, split by the seen card's game. The Seen collection holds Sounds Fishy
 * questions (everyone, strict) AND the owner-only Test Night categories (Quiplash prompts, Wavelength
 * warm-ups — the admin player only), so a plain count per player mixes them (ADM-01/05, 2026-12-14).
 */
export type SeenGame = 'fishy' | 'quiplash' | 'wavelength';
export async function seenCountsByGame(seen: Model<unknown>, cardsCollection: string): Promise<Record<SeenGame, Map<string, number>>> {
  const rows = await seen.aggregate<{ _id: { p: unknown; g: string | null }; n: number }>([
    { $lookup: { from: cardsCollection, localField: 'card', foreignField: '_id', as: 'c' } },
    { $group: { _id: { p: '$player', g: { $arrayElemAt: ['$c.game', 0] } }, n: { $sum: 1 } } },
  ]);
  const by = (game: SeenGame) => new Map(rows.filter((r) => r._id.g === game).map((r) => [String(r._id.p), r.n]));
  return { fishy: by('fishy'), quiplash: by('quiplash'), wavelength: by('wavelength') };
}
