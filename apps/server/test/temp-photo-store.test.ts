import { describe, expect, it } from 'vitest';
import { TEMP_PHOTO_MAX_ITEMS, TempPhotoStore, TempPhotoStoreFullError } from '../src/modules/photos/temp-photo-store';

/** What Do You Meme uploads in memory (owner 2026-12-10): kept until the game is left; full → refuse, never evict. */
describe('TempPhotoStore', () => {
  it('refuses new uploads when full instead of evicting photos a game still needs; retainOnly drops the rest', () => {
    const store = new TempPhotoStore();
    const ids = Array.from({ length: TEMP_PHOTO_MAX_ITEMS }, (_, i) => store.put(Buffer.from(`synthetic-${i}`)));
    expect(() => store.put(Buffer.from('one more'))).toThrow(TempPhotoStoreFullError);
    expect(ids.every((id) => store.has(id))).toBe(true); // nothing evicted
    store.retainOnly(ids.slice(0, 3));
    expect(store.size).toBe(3);
    expect(store.has(ids[5]!)).toBe(false); // an old reference can no longer fetch it
    store.retainOnly([]); // game left
    expect(store.size).toBe(0);
  });
  it('ids are unguessable and unique; an expired entry is gone', () => {
    let now = 1000;
    const store = new TempPhotoStore(() => now);
    const a = store.put(Buffer.from('x'));
    const b = store.put(Buffer.from('y'));
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a).not.toBe(b);
    now += 25 * 60 * 60 * 1000;
    expect(store.has(a)).toBe(false);
  });
});
