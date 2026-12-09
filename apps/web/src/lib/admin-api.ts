import { serverUrl } from '@/lib/server-url';

/**
 * /admin HTTP client (laptop only). Uses the same HttpOnly host-session cookie as /host; every write
 * sends the session's CSRF token (read from /auth/host/session). Errors come back as AdminError with
 * the server's code + human message, so pages can show them as-is.
 */
export class AdminError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

let csrf: string | null = null;

export async function adminSession(): Promise<{ authenticated: boolean } | null> {
  try {
    const res = await fetch(`${serverUrl()}/auth/host/session`, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { authenticated?: boolean; csrfToken?: string };
    csrf = body.csrfToken ?? null;
    return { authenticated: body.authenticated === true };
  } catch {
    return null;
  }
}

async function token(): Promise<string> {
  if (!csrf) await adminSession();
  return csrf ?? '';
}

async function fail(res: Response): Promise<never> {
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  const issues = Array.isArray(body.issues) ? ` — ${(body.issues as string[]).join(' · ')}` : '';
  const message = typeof body.message === 'string' ? body.message : Array.isArray(body.message) ? (body.message as string[]).join(' · ') : res.status === 401 ? 'Signed out — sign in again' : `Request failed (${res.status})`;
  if (res.status === 401) window.dispatchEvent(new Event('bb-admin-signed-out'));
  throw new AdminError(res.status, typeof body.code === 'string' ? body.code : String(res.status), message + issues, body);
}

async function call<T>(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (method !== 'GET') headers['x-csrf-token'] = await token();
  let payload: BodyInit | undefined;
  if (body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array) {
    headers['content-type'] = 'application/octet-stream';
    payload = body as BodyInit;
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(`${serverUrl()}${path}`, { method, credentials: 'include', cache: 'no-store', headers, body: payload });
  } catch {
    throw new AdminError(0, 'unreachable', 'The game server is not reachable — is it running?');
  }
  if (res.status === 403 && method !== 'GET') {
    // session CSRF token may have rotated (signed in again) — refresh once and retry
    csrf = null;
    headers['x-csrf-token'] = await token();
    res = await fetch(`${serverUrl()}${path}`, { method, credentials: 'include', cache: 'no-store', headers, body: payload });
  }
  if (!res.ok) return fail(res);
  if (res.status === 204) return undefined as T;
  const type = res.headers.get('content-type') ?? '';
  return (type.includes('json') ? res.json() : res.text()) as Promise<T>;
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T>(path: string, body?: unknown) => call<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => call<T>('PATCH', path, body),
  del: <T>(path: string) => call<T>('DELETE', path),
  upload: <T>(path: string, file: Blob, headers: Record<string, string> = {}) => call<T>('POST', path, file, { 'x-file-name': encodeURIComponent((file as File).name ?? 'upload'), ...headers }),
};

/** Downloads a protected file (session cookie) and saves it under `name`. Returns false on 204 (nothing to download). */
export async function download(path: string, name: string): Promise<boolean> {
  const res = await fetch(`${serverUrl()}${path}`, { credentials: 'include', cache: 'no-store' });
  if (res.status === 204) return false;
  if (!res.ok) return fail(res);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}
