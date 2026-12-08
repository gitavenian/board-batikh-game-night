import { describe, expect, it } from 'vitest';
import { resolveServerUrl } from '../src/lib/server-url';

describe('resolveServerUrl', () => {
  it('defaults to the local server', () => {
    expect(resolveServerUrl(undefined)).toBe('http://localhost:4000');
    expect(resolveServerUrl('  ')).toBe('http://localhost:4000');
  });
  it('strips trailing slashes', () => {
    expect(resolveServerUrl('http://192.168.1.5:4000/')).toBe('http://192.168.1.5:4000');
  });
  it('rejects non-http values', () => {
    expect(() => resolveServerUrl('ws://x')).toThrow();
  });
});

describe('resolveServerUrl without a configured URL (LAN-ready)', () => {
  it('uses the host the page was opened from, on the server port', () => {
    expect(resolveServerUrl('', { protocol: 'http:', hostname: 'localhost' })).toBe('http://localhost:4000');
    expect(resolveServerUrl(undefined, { protocol: 'http:', hostname: '192.168.1.20' })).toBe('http://192.168.1.20:4000');
  });
  it('an explicit URL still wins', () => {
    expect(resolveServerUrl('http://localhost:4000', { protocol: 'http:', hostname: '192.168.1.20' })).toBe('http://localhost:4000');
  });
  it('"auto" means the same host (LAN launcher)', () => {
    expect(resolveServerUrl('auto', { protocol: 'http:', hostname: '192.168.1.20' })).toBe('http://192.168.1.20:4000');
    expect(resolveServerUrl('AUTO', { protocol: 'http:', hostname: 'localhost' })).toBe('http://localhost:4000');
  });
  it('ignores non-http pages', () => {
    expect(resolveServerUrl(undefined, { protocol: 'file:', hostname: '' })).toBe('http://localhost:4000');
  });
});
