const DEFAULT_SERVER_PORT = 4000;

/**
 * The game server's base URL (no trailing slash).
 *  - NEXT_PUBLIC_SERVER_URL set to a URL → that URL (must be http/https).
 *  - unset, empty or "auto" → the SAME host the page was opened from, on the server port: the laptop opens
 *    http://localhost:3000 → http://localhost:4000; a phone on the Wi-Fi opens
 *    http://<laptop-ip>:3000 → http://<laptop-ip>:4000. No build-time address is baked in.
 *  - no page (server-side render) → http://localhost:4000.
 */
export function resolveServerUrl(raw: string | undefined, page?: { protocol: string; hostname: string }): string {
  const value = (raw ?? '').trim();
  if (value && value.toLowerCase() !== 'auto') {
    if (!/^https?:\/\//.test(value)) throw new Error(`NEXT_PUBLIC_SERVER_URL must start with http:// or https:// (got "${value}")`);
    return value.replace(/\/+$/, '');
  }
  if (page && /^https?:$/.test(page.protocol) && page.hostname) return `${page.protocol}//${page.hostname}:${DEFAULT_SERVER_PORT}`;
  return `http://localhost:${DEFAULT_SERVER_PORT}`;
}

export function serverUrl(): string {
  return resolveServerUrl(process.env.NEXT_PUBLIC_SERVER_URL, typeof window === 'undefined' ? undefined : window.location);
}
