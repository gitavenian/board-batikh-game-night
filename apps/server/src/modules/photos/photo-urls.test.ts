import { describe, expect, it } from 'vitest';
import { PhotoUrlSigner } from './photo-urls';

describe('signed photo URLs', () => {
  const id = '0123456789abcdef01234567';
  it('valid only with the right photo, signature and an unexpired time', () => {
    let now = 1_000_000;
    const signer = new PhotoUrlSigner(() => now);
    const url = new URL(signer.url(id, 60_000), 'http://x');
    const e = url.searchParams.get('e')!;
    const s = url.searchParams.get('s')!;
    expect(url.pathname).toBe(`/photos/${id}`);
    expect(signer.verify(id, e, s)).toBe(true);
    expect(signer.verify('0123456789abcdef01234568', e, s)).toBe(false); // another photo
    expect(signer.verify(id, String(Number(e) + 1), s)).toBe(false); // edited expiry
    expect(signer.verify(id, e, s.slice(0, -1) + (s.endsWith('A') ? 'B' : 'A'))).toBe(false); // edited signature
    expect(signer.verify(id, undefined, s)).toBe(false);
    expect(signer.verify(id, 'abc', s)).toBe(false);
    now = Number(e) + 1;
    expect(signer.verify(id, e, s)).toBe(false); // expired
    expect(new PhotoUrlSigner(() => 1_000_000).verify(id, e, s)).toBe(false); // other server key (restart)
  });
});
