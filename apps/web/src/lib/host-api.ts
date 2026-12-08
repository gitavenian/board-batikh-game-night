import { serverUrl } from '@/lib/server-url';
import type { SignInError } from '@/components/host/HostSignIn';

/**
 * Laptop host session (server: /auth/host/*). The session cookie is HttpOnly + SameSite=Strict and
 * set by the server; the browser only ever sends it back (credentials: 'include'). The passphrase is
 * sent once over the loopback connection and never stored by the page.
 */
export async function hostSession(): Promise<{ ok: true; authenticated: boolean } | { ok: false }> {
  try {
    const res = await fetch(`${serverUrl()}/auth/host/session`, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return { ok: false };
    const body = (await res.json()) as { authenticated?: boolean };
    return { ok: true, authenticated: body.authenticated === true };
  } catch {
    return { ok: false };
  }
}

export async function hostSignIn(passphrase: string): Promise<SignInError | null> {
  let res: Response;
  try {
    res = await fetch(`${serverUrl()}/auth/host/login`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ passphrase }),
    });
  } catch {
    return 'unreachable';
  }
  if (res.ok) return null;
  if (res.status === 401) return 'wrong';
  if (res.status === 429) return 'rateLimited';
  if (res.status === 503) return 'notConfigured';
  if (res.status === 403) return 'notThisLaptop';
  return 'unknown';
}
