import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';

/**
 * Secure photo delivery (2026-12-08): photos are never public files. The server puts a SHORT-LIVED
 * SIGNED URL for a photo into the views it builds for an authorized device; the photo endpoint
 * serves only URLs whose signature (HMAC over photo id + expiry, per-process random key) is valid
 * and not expired. So a device can load exactly the photos its own view contains — e.g. the join
 * list's avatars — and nothing else; ids are not enumerable, links expire, and a server restart
 * invalidates every old link (views are re-sent on reconnect).
 */
export const PHOTO_URL_TTL_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class PhotoUrlSigner {
  private readonly key = randomBytes(32);

  constructor(private readonly now: () => number = Date.now) {}

  private mac(photoId: string, expires: number): string {
    return createHmac('sha256', this.key).update(`${photoId}.${expires}`).digest('base64url');
  }

  /** Relative URL served by the API (`/photos/:id?e=…&s=…`). Expiry is rounded so views stay stable. */
  url(photoId: string, ttlMs = PHOTO_URL_TTL_MS): string {
    const step = 10 * 60 * 1000;
    const expires = Math.ceil((this.now() + ttlMs) / step) * step;
    return `/photos/${photoId}?e=${expires}&s=${this.mac(photoId, expires)}`;
  }

  /**
   * What Do You Meme judge upload (in-memory only): `/photos/temp/:id?e=…&s=…`. Short-lived; the route
   * also requires the upload to still be in memory (it is dropped as soon as the round no longer uses it).
   */
  tempUrl(tempId: string, ttlMs = 3 * 60 * 60 * 1000): string {
    const step = 60 * 1000;
    const expires = Math.ceil((this.now() + ttlMs) / step) * step;
    return `/photos/temp/${tempId}?e=${expires}&s=${this.mac(`t:${tempId}`, expires)}`;
  }

  verifyTemp(tempId: string, expires: unknown, signature: unknown): boolean {
    return this.verify(`t:${tempId}`, expires, signature);
  }

  verify(photoId: string, expires: unknown, signature: unknown): boolean {
    if (typeof expires !== 'string' || typeof signature !== 'string' || !/^\d{1,16}$/.test(expires)) return false;
    const e = Number(expires);
    if (e <= this.now()) return false;
    const expected = Buffer.from(this.mac(photoId, e));
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}
