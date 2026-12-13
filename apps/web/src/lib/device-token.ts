/**
 * This device's token (design.md Topic 3/9; SYS-01 fix 2026-12-13).
 *
 * The token is 256 random bits generated here. It is only ever sent in the Socket.IO handshake
 * (`auth.token`) and in the header of a What Do You Meme photo upload (HTTP POST, same origins only) —
 * never in a URL. The server stores only its hash; device sessions belong to one night, so a token from
 * an earlier night simply matches nothing and the phone behaves as a new device.
 *
 * Where it lives:
 *  - `sessionStorage` = THIS tab's token (survives a refresh and navigating away and back in the tab).
 *  - `localStorage`  = the browser's LAST AUTHORIZED token (written once the server says this tab is an
 *    active / return-only player). It survives closing the tab, reopening from the QR code or the home
 *    screen and Android discarding the tab — so a returning phone is recognised (no take-over).
 *  - "Each tab can be a different player" (testing alone, design.md Topic 3) still works: a NEW tab adopts
 *    the stored token only if no other live tab of this browser holds it right now; otherwise it makes its
 *    own. A duplicated tab (which copies sessionStorage) does the same.
 *
 * "Is another live tab holding it?" — Web Locks (`navigator.locks`, a lock per token held for the tab's
 * lifetime; released automatically when the tab closes). Web Locks need a secure context, so on the
 * plain-http LAN address phones use a BroadcastChannel probe instead (live tabs answer for their token).
 * With neither available the stored token is adopted (a phone has one tab).
 */
const TAB_KEY = 'bb-device-token';
const LAST_KEY = 'bb-device-token-last';
const TOKEN_RE = /^[A-Za-z0-9_-]{32,256}$/;
const CHANNEL = 'bb-device-token';

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
interface LockManagerLike {
  request(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, callback: (lock: unknown) => unknown): Promise<unknown>;
}
interface ChannelLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  close?(): void;
}
export interface TokenEnv {
  session: KV | null;
  local: KV | null;
  locks: LockManagerLike | null;
  channel: (() => ChannelLike) | null;
  random: (bytes: Uint8Array) => void;
  /** How long a token that this tab already had (refresh) waits for the previous page to let go. */
  ownWaitMs?: number;
  /** How long a stored token is waited for / probed before this tab makes its own. */
  adoptWaitMs?: number;
}

const valid = (t: string | null | undefined): t is string => typeof t === 'string' && TOKEN_RE.test(t);

function read(store: KV | null, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null; // storage disabled (private mode, settings): behave as a new device
  }
}
function write(store: KV | null, key: string, value: string): void {
  try {
    store?.setItem(key, value);
  } catch {
    /* storage full / disabled: the token still works for this page */
  }
}

/** Short NON-secret fingerprint (FNV-1a) so lock names / probes never carry the token itself. */
export function fingerprint(token: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(16)}-${token.length}`;
}

function newToken(random: TokenEnv['random']): string {
  const bytes = new Uint8Array(32);
  random(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Tries to take the per-token lock (waiting up to `waitMs`); once granted it is held for the page's lifetime. */
function takeLock(locks: LockManagerLike, token: string, waitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const controller = typeof AbortController === 'function' && waitMs > 0 ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), waitMs) : null;
    locks
      .request(`bb-device:${fingerprint(token)}`, controller ? { signal: controller.signal } : { ifAvailable: true }, (lock) => {
        if (timer) clearTimeout(timer);
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        return new Promise(() => undefined); // never settles → held until the tab goes away
      })
      .catch(() => resolve(false)); // aborted (still held elsewhere) or not allowed
  });
}

type Probe = { t: 'probe'; fp: string; nonce: number } | { t: 'held'; fp: string; nonce: number } | { t: 'claiming'; fp: string; nonce: number; mine: number };

/**
 * BroadcastChannel stand-in for the lock (http LAN): live tabs answer "held" for their token; two tabs
 * probing the same token at once settle it by their random numbers (the lower one keeps it).
 */
class ChannelHolder {
  private held: string | null = null;
  private probing: { fp: string; nonce: number; taken: boolean } | null = null;
  /** Other tabs' recent probes (they may still be deciding when this tab starts probing). */
  private recent: { fp: string; nonce: number; at: number }[] = [];
  constructor(private readonly channel: ChannelLike) {
    channel.addEventListener('message', (event) => this.onMessage(event.data as Probe));
  }
  private onMessage(m: Probe): void {
    if (!m || typeof m !== 'object' || typeof m.fp !== 'string') return;
    if (m.t === 'probe') {
      this.recent = [...this.recent.filter((r) => Date.now() - r.at < 2000), { fp: m.fp, nonce: m.nonce, at: Date.now() }];
      if (this.held === m.fp) this.channel.postMessage({ t: 'held', fp: m.fp, nonce: m.nonce });
      else if (this.probing?.fp === m.fp && this.probing.nonce !== m.nonce) {
        // both tabs are probing the same token: the lower number keeps it — decided the same way on both sides
        this.channel.postMessage({ t: 'claiming', fp: m.fp, nonce: m.nonce, mine: this.probing.nonce });
        if (m.nonce < this.probing.nonce) this.probing.taken = true;
      }
    } else if (this.probing && m.fp === this.probing.fp && m.nonce === this.probing.nonce) {
      if (m.t === 'held' || (m.t === 'claiming' && m.mine < this.probing.nonce)) this.probing.taken = true;
    }
  }
  async take(token: string, waitMs: number): Promise<boolean> {
    const fp = fingerprint(token);
    const nonce = Math.random();
    // a tab that started probing the same token just before (lower number) wins without waiting for its reply
    const earlier = this.recent.some((r) => r.fp === fp && r.nonce < nonce && Date.now() - r.at < 2000);
    this.probing = { fp, nonce, taken: earlier };
    this.channel.postMessage({ t: 'probe', fp, nonce });
    await new Promise((r) => setTimeout(r, waitMs));
    const taken = this.probing.taken;
    this.probing = null;
    if (!taken) this.held = fp;
    return !taken;
  }
  hold(token: string): void {
    this.held = fingerprint(token);
  }
}

export function createDeviceTokenStore(env: TokenEnv) {
  let acquired: Promise<string> | null = null;
  let current: string | null = null;
  let holder: ChannelHolder | null = null;
  const ownWait = env.ownWaitMs ?? 1500;
  const adoptWait = env.adoptWaitMs ?? 300;

  async function exclusive(token: string, waitMs: number): Promise<boolean> {
    if (env.locks) return takeLock(env.locks, token, waitMs);
    if (env.channel) {
      try {
        holder ??= new ChannelHolder(env.channel());
        return await holder.take(token, waitMs);
      } catch {
        return true; // no way to tell: a phone has one tab — prefer the stored token
      }
    }
    return true;
  }

  async function decide(): Promise<string> {
    // 1. This tab's own token (refresh / navigated back): keep it unless another live tab has it (duplicated tab).
    const own = read(env.session, TAB_KEY);
    if (valid(own) && (await exclusive(own, ownWait))) return own;
    // 2. The browser's last authorized token, unless a live tab is using it (a second test tab).
    const last = read(env.local, LAST_KEY);
    if (valid(last) && last !== own && (await exclusive(last, adoptWait))) return last;
    // 3. A brand-new device token for this tab.
    const fresh = newToken(env.random);
    await exclusive(fresh, 0);
    return fresh;
  }

  return {
    /** This tab's token, decided once per page (async: it may wait briefly for other tabs). */
    acquire(): Promise<string> {
      acquired ??= decide().then((token) => {
        current = token;
        write(env.session, TAB_KEY, token);
        holder?.hold(token);
        return token;
      });
      return acquired;
    },
    /** This tab's token right now (sync; for upload headers once the socket is up). */
    current(): string {
      if (current) return current;
      const own = read(env.session, TAB_KEY);
      if (valid(own)) return (current = own);
      const fresh = newToken(env.random);
      write(env.session, TAB_KEY, fresh);
      return (current = fresh);
    },
    /** The server confirmed this tab's token as a player's (active or return-only) session: remember it. */
    remember(token: string): void {
      if (valid(token)) write(env.local, LAST_KEY, token);
    },
  };
}

let store: ReturnType<typeof createDeviceTokenStore> | null = null;
function browserStore(): ReturnType<typeof createDeviceTokenStore> {
  if (store) return store;
  const safe = <T,>(get: () => T): T | null => {
    try {
      return get() ?? null;
    } catch {
      return null;
    }
  };
  const locks = safe(() => (navigator as Navigator & { locks?: LockManagerLike }).locks) ?? null;
  store = createDeviceTokenStore({
    session: safe(() => window.sessionStorage),
    local: safe(() => window.localStorage),
    locks: locks && typeof locks.request === 'function' ? locks : null,
    channel: typeof BroadcastChannel === 'function' ? () => new BroadcastChannel(CHANNEL) : null,
    random: (bytes) => crypto.getRandomValues(bytes),
  });
  return store;
}

/** This tab's device token, decided once per page (see above). Use before opening the socket. */
export function acquireDeviceToken(): Promise<string> {
  return browserStore().acquire();
}

/** This tab's device token (sync) — e.g. the Meme upload header. */
export function deviceToken(): string {
  return browserStore().current();
}

/** Called when the server says this tab's token is a player's session (active or return-only). */
export function rememberDeviceToken(token: string): void {
  browserStore().remember(token);
}
