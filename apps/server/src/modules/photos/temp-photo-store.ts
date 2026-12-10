import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';

/**
 * What Do You Meme judge uploads (decisions.md §11, design.md Topic 10 — approved 2026-12-06):
 * the processed image bytes live ONLY here, in server memory, until the game is left (Back to menu), is
 * cancelled or disposed (lifetime extended by the owner 2026-12-10; previously the current round). Never in a Photo,
 * LiveState, another collection, a backup, a log or on disk; no Save. The game state keeps just the
 * opaque id. The gameplay bridge calls `retainOnly` after every change, so an upload disappears as soon
 * as the game no longer uses it (preview replaced / abandoned, game left / cancelled); a server restart loses
 * everything (recovery: re-upload or restart the round). Memory caps REFUSE new uploads when full — a photo
 * the game still needs is never evicted. A maximum age is a last backstop only.
 */
export const TEMP_PHOTO_MAX_ITEMS = 80;
export const TEMP_PHOTO_MAX_BYTES = 120_000_000;
export const TEMP_PHOTO_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export class TempPhotoStoreFullError extends Error {
  constructor() {
    super('Temporary photo memory is full');
    this.name = 'TempPhotoStoreFullError';
  }
}

interface Entry {
  data: Buffer;
  mime: 'image/webp';
  createdAt: number;
}

@Injectable()
export class TempPhotoStore {
  private readonly items = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Stores processed (validated, metadata-free WebP) bytes; returns an unguessable opaque id. */
  put(data: Buffer): string {
    this.expire();
    const bytes = [...this.items.values()].reduce((n, e) => n + e.data.length, 0);
    if (this.items.size >= TEMP_PHOTO_MAX_ITEMS || bytes + data.length > TEMP_PHOTO_MAX_BYTES) throw new TempPhotoStoreFullError();
    const id = randomBytes(24).toString('base64url');
    this.items.set(id, { data, mime: 'image/webp', createdAt: this.now() });
    return id;
  }

  get(id: string): Entry | null {
    this.expire();
    return this.items.get(id) ?? null;
  }

  has(id: string): boolean {
    return !!this.get(id);
  }

  delete(id: string): void {
    this.items.delete(id);
  }

  /** Keeps only the uploads the running game still references; everything else is dropped now. */
  retainOnly(ids: readonly string[]): void {
    const keep = new Set(ids);
    for (const id of [...this.items.keys()]) if (!keep.has(id)) this.items.delete(id);
    this.expire();
  }

  get size(): number {
    return this.items.size;
  }

  private expire(): void {
    const cutoff = this.now() - TEMP_PHOTO_MAX_AGE_MS;
    for (const [id, e] of this.items) if (e.createdAt < cutoff) this.items.delete(id);
  }
}
