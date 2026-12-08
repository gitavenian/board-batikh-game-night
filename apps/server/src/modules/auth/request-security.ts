/** Small, dependency-free request checks shared by HTTP and Socket.IO (decided 2026-12-08). */

/** True for the laptop's own loopback addresses (IPv4, IPv6 and IPv4-mapped IPv6). */
export function isLoopback(address: string | undefined | null): boolean {
  if (!address) return false;
  const a = address.trim().toLowerCase();
  return a === '127.0.0.1' || a.startsWith('127.') || a === '::1' || a === '::ffff:127.0.0.1' || a.startsWith('::ffff:127.');
}

/** Exact match against the configured browser origins. A missing Origin is NOT allowed. */
export function isAllowedOrigin(origin: string | undefined | null, allowed: readonly string[]): boolean {
  return typeof origin === 'string' && origin.length > 0 && allowed.includes(origin);
}

/** Minimal Cookie header parser (no dependency). */
export function parseCookies(header: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const name = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

export const HOST_COOKIE = 'bb_host';

/** Minimal HTTP request/response shapes used by the host guard/controller (no express types needed). */
export interface HttpRequestLike {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  socket: { remoteAddress?: string };
  hostSession?: unknown;
}
export interface HttpResponseLike {
  setHeader(name: string, value: string): unknown;
}
export const headerValue = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
