/**
 * This device's token for tonight (design.md Topic 3/9: device memory is per night; a refresh or a
 * locked phone reconnects automatically; "tabs in the same browser must each be able to act as a
 * different player" → kept in sessionStorage, i.e. per browser tab). It is only ever sent in the
 * Socket.IO handshake (`auth.token`) and in the header of a What Do You Meme photo upload (HTTP POST,
 * same origins only) — never in a URL. The server stores only its hash.
 */
const KEY = 'bb-device-token';

function newToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function deviceToken(): string {
  const existing = sessionStorage.getItem(KEY);
  if (existing && /^[A-Za-z0-9_-]{32,256}$/.test(existing)) return existing;
  const token = newToken();
  sessionStorage.setItem(KEY, token);
  return token;
}
