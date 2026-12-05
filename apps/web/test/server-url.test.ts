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
