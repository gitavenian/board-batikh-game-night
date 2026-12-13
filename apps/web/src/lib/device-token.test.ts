import { describe, expect, it } from 'vitest';
import { createDeviceTokenStore, fingerprint, type TokenEnv } from './device-token';

/** In-memory Storage. */
function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), map: m };
}

/** A browser-wide Web Locks stand-in: each tab gets a handle; `close(tab)` releases that tab's locks. */
function lockBrowser() {
  const held = new Map<string, string>(); // lock name → tab id
  const waiters: { name: string; tab: string; grant: () => void }[] = [];
  const release = (name: string) => {
    held.delete(name);
    const i = waiters.findIndex((w) => w.name === name);
    if (i >= 0) waiters.splice(i, 1)[0]!.grant();
  };
  return {
    held,
    close(tab: string) {
      for (const [name, t] of [...held]) if (t === tab) release(name);
    },
    tab(tab: string) {
      return {
        request(name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => unknown): Promise<unknown> {
          return new Promise((resolve, reject) => {
            const grant = () => {
              held.set(name, tab);
              resolve(cb({ name }));
            };
            if (!held.has(name)) return grant();
            if (options.ifAvailable) return resolve(cb(null));
            const w = { name, tab, grant };
            waiters.push(w);
            options.signal?.addEventListener('abort', () => {
              const i = waiters.indexOf(w);
              if (i >= 0) waiters.splice(i, 1);
              reject(new Error('AbortError'));
            });
          });
        },
      };
    },
  };
}

/** A BroadcastChannel stand-in: messages reach every OTHER open channel asynchronously. */
function channelBus() {
  const members = new Set<{ deliver: (data: unknown) => void; frozen: boolean }>();
  return {
    make(frozen = false) {
      const listeners: ((e: { data: unknown }) => void)[] = [];
      const me = { deliver: (data: unknown) => listeners.forEach((l) => l({ data })), frozen };
      members.add(me);
      return {
        postMessage(data: unknown) {
          for (const m of members) if (m !== me && !m.frozen) setTimeout(() => m.deliver(JSON.parse(JSON.stringify(data))), 1);
        },
        addEventListener(_t: 'message', l: (e: { data: unknown }) => void) {
          listeners.push(l);
        },
        close() {
          members.delete(me);
        },
      };
    },
  };
}

let seed = 1;
const random = (bytes: Uint8Array) => {
  for (let i = 0; i < bytes.length; i++) bytes[i] = (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 0xff;
};
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

describe('device token storage (SYS-01)', () => {
  const env = (over: Partial<TokenEnv>): TokenEnv => ({ session: memory(), local: memory(), locks: null, channel: null, random, ownWaitMs: 40, adoptWaitMs: 20, ...over });

  it('a fresh browser makes a 256-bit token; remember() stores it as the last authorized one', async () => {
    const local = memory();
    const s = createDeviceTokenStore(env({ local }));
    const t = await s.acquire();
    expect(t).toMatch(TOKEN);
    expect(local.map.size).toBe(0); // not remembered until the server confirms a session
    s.remember(t);
    expect(local.getItem('bb-device-token-last')).toBe(t);
    expect(await s.acquire()).toBe(t); // decided once per page
    expect(s.current()).toBe(t);
  });

  it('tab closed / reopened from the QR / discarded: the new tab adopts the remembered token (no lock API, no channel)', async () => {
    const local = memory();
    const first = createDeviceTokenStore(env({ local }));
    const t = await first.acquire();
    first.remember(t);
    const reopened = createDeviceTokenStore(env({ local })); // new tab: empty sessionStorage
    expect(await reopened.acquire()).toBe(t);
  });

  it('refresh keeps the tab token even when its old page still holds the lock for a moment', async () => {
    const browser = lockBrowser();
    const session = memory();
    const local = memory();
    const before = createDeviceTokenStore(env({ session, local, locks: browser.tab('page1') }));
    const t = await before.acquire();
    before.remember(t);
    const after = createDeviceTokenStore(env({ session, local, locks: browser.tab('page2'), ownWaitMs: 500 }));
    const pending = after.acquire();
    setTimeout(() => browser.close('page1'), 30); // the old page unloads a little later
    expect(await pending).toBe(t);
  });

  it('Web Locks: a second live tab gets its OWN token (each tab can be a different player); after the first tab closes a new tab adopts the remembered one', async () => {
    const browser = lockBrowser();
    const local = memory();
    const tab1 = createDeviceTokenStore(env({ local, locks: browser.tab('t1') }));
    const t1 = await tab1.acquire();
    tab1.remember(t1);
    const tab2 = createDeviceTokenStore(env({ local, locks: browser.tab('t2') }));
    const t2 = await tab2.acquire();
    expect(t2).not.toBe(t1);
    expect(t2).toMatch(TOKEN);
    tab2.remember(t2); // tab 2 joined as another player → it is now the last authorized token
    browser.close('t1');
    browser.close('t2');
    const tab3 = createDeviceTokenStore(env({ local, locks: browser.tab('t3') }));
    expect(await tab3.acquire()).toBe(t2);
  });

  it('a duplicated tab (copied sessionStorage) does not share the token with the live original', async () => {
    const browser = lockBrowser();
    const session1 = memory();
    const tab1 = createDeviceTokenStore(env({ session: session1, locks: browser.tab('t1') }));
    const t1 = await tab1.acquire();
    const copy = memory();
    copy.setItem('bb-device-token', t1);
    const dup = createDeviceTokenStore(env({ session: copy, locks: browser.tab('dup') }));
    const t2 = await dup.acquire();
    expect(t2).not.toBe(t1);
    expect(copy.getItem('bb-device-token')).toBe(t2);
  });

  it('BroadcastChannel fallback (plain-http LAN): a live tab answers for its token; a closed one does not', async () => {
    const bus = channelBus();
    const local = memory();
    const tab1 = createDeviceTokenStore(env({ local, channel: () => bus.make() }));
    const t1 = await tab1.acquire();
    tab1.remember(t1);
    const tab2 = createDeviceTokenStore(env({ local, channel: () => bus.make() }));
    expect(await tab2.acquire()).not.toBe(t1);
    // a phone reopening after the old tab is gone: nobody answers → adopt
    const lonely = channelBus();
    const reopened = createDeviceTokenStore(env({ local, channel: () => lonely.make() }));
    expect(await reopened.acquire()).toBe(t1);
  });

  it('BroadcastChannel: two new tabs probing at once — exactly one adopts the stored token', async () => {
    for (let round = 0; round < 15; round++) {
      const bus = channelBus();
      const local = memory();
      local.setItem('bb-device-token-last', 'A'.repeat(43));
      const a = createDeviceTokenStore(env({ local, channel: () => bus.make(), adoptWaitMs: 120 }));
      const b = createDeviceTokenStore(env({ local, channel: () => bus.make(), adoptWaitMs: 120 }));
      const stagger = round % 4; // 0–3 ms apart: probes cross in every order
      const [ta, tb] = await Promise.all([a.acquire(), new Promise<string>((r) => setTimeout(() => void b.acquire().then(r), stagger))]);
      expect([ta, tb].filter((t) => t === 'A'.repeat(43))).toHaveLength(1);
    }
  }, 10_000);

  it('storage disabled or throwing: still a working per-page token, no errors', async () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => undefined };
    const s = createDeviceTokenStore(env({ session: broken, local: broken }));
    const t = await s.acquire();
    expect(t).toMatch(TOKEN);
    expect(() => s.remember(t)).not.toThrow();
    expect(s.current()).toBe(t);
  });

  it('malformed stored values are ignored; lock names / probes never contain the token', async () => {
    const local = memory();
    local.setItem('bb-device-token-last', 'short');
    const browser = lockBrowser();
    const s = createDeviceTokenStore(env({ local, locks: browser.tab('x') }));
    const t = await s.acquire();
    expect(t).not.toBe('short');
    expect([...browser.held.keys()]).toEqual([`bb-device:${fingerprint(t)}`]);
    expect([...browser.held.keys()].join()).not.toContain(t);
  });
});
