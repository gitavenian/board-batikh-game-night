const DEFAULT_SERVER_URL = 'http://localhost:4000';

/** Normalises the configured server URL (no trailing slash). */
export function resolveServerUrl(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) return DEFAULT_SERVER_URL;
  if (!/^https?:\/\//.test(value)) throw new Error(`NEXT_PUBLIC_SERVER_URL must start with http:// or https:// (got "${value}")`);
  return value.replace(/\/+$/, '');
}

export const SERVER_URL = resolveServerUrl(process.env.NEXT_PUBLIC_SERVER_URL);
