import { describe, expect, it } from 'vitest';
import { isLaptopHost } from '../src/lib/laptop-host';

describe('laptop-only pages (/host, /admin)', () => {
  it('allows the laptop itself', () => {
    for (const h of ['localhost:3000', 'localhost', '127.0.0.1:3000', '[::1]:3000', 'LOCALHOST:3000']) expect(isLaptopHost(h)).toBe(true);
  });
  it('refuses Wi-Fi addresses and anything else', () => {
    for (const h of ['192.168.1.20:3000', '10.0.0.5:3000', 'laptop.local:3000', 'localhost.evil.test', '', null]) expect(isLaptopHost(h)).toBe(false);
  });
});
