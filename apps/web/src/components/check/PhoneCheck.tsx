'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { photoSrc } from '@/lib/photo';
import { serverUrl } from '@/lib/server-url';
import s from './check.module.css';

/**
 * /checkphone — neutral pre-game connection check (owner 2026-12-09). Runs the SAME connection path
 * the game uses (web page → game server over HTTP → Socket.IO websocket on the same server with the
 * same origin rules → signed image link → reconnect) and reports anonymously. It never shows names,
 * never joins anything and never moves on to the game.
 */
const STEPS = [
  { key: 'frontend', label: 'This page', wait: 'Opening…' },
  { key: 'backend', label: 'The host laptop', wait: 'Reaching the laptop…' },
  { key: 'socket', label: 'Live connection', wait: 'Connecting…' },
  { key: 'roundtrip', label: 'Messages both ways', wait: 'Sending and receiving…' },
  { key: 'image', label: 'Pictures', wait: 'Loading a test picture…' },
  { key: 'browser', label: 'This browser', wait: 'Checking features…' },
  { key: 'reconnect', label: 'Reconnecting', wait: 'Dropping and reconnecting…' },
] as const;
type Key = (typeof STEPS)[number]['key'];
type State = 'pending' | 'running' | 'ok' | 'failed' | 'skipped';

const ADVICE: Record<Key, { what: string; tips: string[] }> = {
  frontend: { what: 'This page did not load completely.', tips: ['Reload the page.', 'Make sure you are on the host’s Wi-Fi.'] },
  backend: {
    what: 'Your phone can’t reach the host laptop.',
    tips: ['Connect to the same Wi-Fi as the host (not mobile data or a guest network).', 'If a VPN or “private relay” app is on, pause it for this Wi-Fi, then retry.', 'Check that you typed the address exactly, or scan the QR again.'],
  },
  socket: {
    what: 'The live connection was blocked.',
    tips: ['Tap Retry — it sometimes needs a second try.', 'Try another browser (Safari or Chrome).', 'If a VPN, ad blocker or “Low Data Mode” is on, pause it for this Wi-Fi.'],
  },
  roundtrip: { what: 'Messages did not come back in time.', tips: ['Move closer to the router and tap Retry.', 'Close other apps that use a lot of data.'] },
  image: { what: 'The test picture didn’t load.', tips: ['Tap Retry.', 'If a content blocker or “Low Data Mode” is on, pause it for this Wi-Fi.'] },
  browser: { what: 'This browser is missing something the check needs.', tips: ['Update your browser, or open this page in Safari or Chrome.', 'Don’t use a private/incognito tab that blocks storage.'] },
  reconnect: { what: 'The connection dropped and didn’t come back.', tips: ['Move closer to the router and tap Retry.', 'Keep the screen on during the check.'] },
};

function deviceId(): string {
  const make = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    const known = localStorage.getItem('connection-check-device');
    if (known && /^[a-f0-9]{32}$/.test(known)) return known;
    const id = make();
    localStorage.setItem('connection-check-device', id);
    return id;
  } catch {
    return make();
  }
}

function browserName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : 'Other';
  const b = /CriOS|Chrome\//.test(ua) && !/Edg\//.test(ua) ? 'Chrome' : /Edg\//.test(ua) ? 'Edge' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${b} · ${os}`;
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

export function PhoneCheck() {
  const [states, setStates] = useState<Record<Key, State>>(() => Object.fromEntries(STEPS.map((x) => [x.key, 'pending'])) as Record<Key, State>);
  const [phase, setPhase] = useState<'checking' | 'ready' | 'failed'>('checking');
  const [connected, setConnected] = useState<boolean | null>(null);
  const [run, setRun] = useState(0);
  const socketRef = useRef<Socket | null>(null);

  const check = useCallback(async () => {
    const st = Object.fromEntries(STEPS.map((x) => [x.key, 'pending'])) as Record<Key, State>;
    const set = (k: Key, v: State) => {
      st[k] = v;
      setStates({ ...st });
    };
    const skipRest = (from: Key) => {
      let after = false;
      for (const x of STEPS) {
        if (x.key === from) after = true;
        else if (after && st[x.key] === 'pending') set(x.key, 'skipped');
      }
    };
    socketRef.current?.disconnect();
    socketRef.current = null;

    // 1 frontend: this page's own server answers again (not just a cached page)
    set('frontend', 'running');
    try {
      const r = await withTimeout(fetch(`${window.location.origin}${window.location.pathname}?probe=${Date.now()}`, { cache: 'no-store' }), 6000);
      set('frontend', r.ok ? 'ok' : 'failed');
    } catch {
      set('frontend', 'failed');
    }
    // 2 backend (the game server over HTTP, same origin rules as the game)
    set('backend', 'running');
    let backendOk: boolean;
    try {
      const r = await withTimeout(fetch(`${serverUrl()}/check/ping`, { cache: 'no-store' }), 7000);
      backendOk = r.ok && (await r.json()).ok === true;
    } catch {
      backendOk = false;
    }
    set('backend', backendOk ? 'ok' : 'failed');
    // 6 browser features (independent — checked even when the network fails)
    const features = [typeof WebSocket === 'function', typeof fetch === 'function', typeof Promise === 'function', !!window.crypto?.getRandomValues, (() => { try { localStorage.setItem('connection-check-probe', '1'); localStorage.removeItem('connection-check-probe'); return true; } catch { return false; } })()];
    if (!backendOk) {
      skipRest('backend');
      set('browser', features.every(Boolean) ? 'ok' : 'failed');
      setPhase('failed');
      return;
    }
    // 3 socket (same Socket.IO server + websocket transport as the game)
    set('socket', 'running');
    const socket = io(`${serverUrl()}/check`, { path: '/socket.io', transports: ['websocket'], auth: { device: deviceId() }, reconnectionDelayMax: 3000, timeout: 8000, forceNew: true }); // a fresh connection every check
    socketRef.current = socket;
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    let hello: { imageUrl: string } | null = null;
    const helloSeen = new Promise<{ imageUrl: string }>((resolve) =>
      socket.on('hello', (h: { imageUrl: string }, ack?: () => void) => {
        ack?.(); // server → phone round trip
        hello = h;
        resolve(h);
      }),
    );
    try {
      await withTimeout(new Promise<void>((resolve, reject) => {
        if (socket.connected) return resolve();
        socket.once('connect', () => resolve());
        socket.once('connect_error', () => reject(new Error('connect')));
      }), 9000);
      await withTimeout(helloSeen, 6000);
      set('socket', 'ok');
    } catch {
      set('socket', 'failed');
      skipRest('socket');
      set('browser', features.every(Boolean) ? 'ok' : 'failed');
      setPhase('failed');
      return;
    }
    // 4 messages both ways (phone → server → phone, three times)
    set('roundtrip', 'running');
    let rtt = 0;
    try {
      for (let n = 1; n <= 3; n++) {
        const t0 = performance.now();
        const r = (await withTimeout(socket.timeout(5000).emitWithAck('probe', { n }), 6000)) as { n: number };
        if (r.n !== n) throw new Error('mismatch');
        rtt += performance.now() - t0;
      }
      set('roundtrip', 'ok');
    } catch {
      set('roundtrip', 'failed');
    }
    // 5 image through the game's signed photo route
    set('image', 'running');
    const src = photoSrc((hello as { imageUrl: string } | null)?.imageUrl);
    const imageOk = src
      ? await withTimeout(
          new Promise<boolean>((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img.naturalWidth > 0);
            img.onerror = () => resolve(false);
            img.src = src;
          }),
          8000,
        ).catch(() => false)
      : false;
    set('image', imageOk ? 'ok' : 'failed');
    set('browser', features.every(Boolean) ? 'ok' : 'failed');
    // 7 reconnect: drop the transport, Socket.IO must come back by itself
    set('reconnect', 'running');
    try {
      await withTimeout(new Promise<void>((resolve) => {
        socket.once('disconnect', () => socket.once('connect', () => resolve()));
        socket.io.engine.close();
      }), 12000);
      set('reconnect', 'ok');
    } catch {
      set('reconnect', 'failed');
    }
    const steps = Object.fromEntries(STEPS.map((x) => [x.key, st[x.key] === 'ok' ? 'ok' : st[x.key] === 'failed' ? 'failed' : 'skipped']));
    let verified: boolean;
    try {
      const r = (await withTimeout(socket.timeout(6000).emitWithAck('report', { steps, browser: browserName(), rttMs: Math.round(rtt / 3) }), 7000)) as { verified?: boolean };
      verified = r.verified === true;
    } catch {
      verified = false;
    }
    setPhase(verified ? 'ready' : 'failed');
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void check(), 0);
    return () => {
      clearTimeout(t);
      socketRef.current?.disconnect();
    };
  }, [check, run]);

  const done = STEPS.filter((x) => ['ok', 'failed', 'skipped'].includes(states[x.key])).length;
  const failed = STEPS.filter((x) => states[x.key] === 'failed');
  const summary = STEPS.map((x, i) => `${i + 1}${states[x.key] === 'ok' ? '✓' : states[x.key] === 'failed' ? '✗' : '–'}`).join(' ');

  return (
    <main className={s.page}>
      <div className={s.snow} aria-hidden="true" />
      <div className={s.inner}>
        <Snowflake />
        {phase === 'ready' ? (
          <div className={s.success} role="status">
            <h1 className={s.h1}>You’re ready!</h1>
            <p className={s.lead} style={{ marginTop: 10, fontSize: 18 }}>
              Enjoy Secret Santa. Something special is coming soon…
            </p>
            {connected === false ? <p className={s.lead} style={{ marginTop: 18, fontSize: 13 }}>(Your check is saved — it’s fine if your phone locks now.)</p> : null}
          </div>
        ) : (
          <>
            <h1 className={s.h1}>{phase === 'failed' ? 'Almost there' : 'Checking your connection'}</h1>
            <p className={s.lead}>{phase === 'failed' ? 'Something didn’t work yet. Here’s what we found:' : 'This takes a few seconds. Keep this screen open.'}</p>
            {phase === 'checking' ? (
              <div className={s.progress} aria-hidden="true">
                <div className={s.progressBar} style={{ width: `${(done / STEPS.length) * 100}%` }} />
              </div>
            ) : null}
            <div className={s.card}>
              <ul className={s.steps} aria-live="polite">
                {STEPS.map((x) => {
                  const v = states[x.key];
                  return (
                    <li key={x.key} className={s.step}>
                      <span className={`${s.icon} ${v === 'ok' ? s.ok : v === 'failed' ? s.fail : v === 'running' ? s.wait : s.skip}`} aria-hidden="true">
                        {v === 'ok' ? '✓' : v === 'failed' ? '!' : v === 'skipped' ? '–' : ''}
                      </span>
                      <span className={s.stepText}>
                        {x.label}
                        <small>{v === 'ok' ? 'Works' : v === 'failed' ? 'Didn’t work' : v === 'skipped' ? 'Not checked (needs the step above)' : v === 'running' ? x.wait : 'Waiting'}</small>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
            {phase === 'failed' ? (
              <>
                {failed.map((f) => (
                  <div key={f.key} className={s.card}>
                    <b>{ADVICE[f.key].what}</b>
                    <ul className={s.tips}>
                      {ADVICE[f.key].tips.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </div>
                ))}
                <button type="button" className={s.button} onClick={() => setRun((r) => r + 1)}>
                  Retry
                </button>
                <p className={s.lead} style={{ fontSize: 14 }}>
                  Still stuck? Show this screen to the host.
                </p>
                <p className={s.code} aria-label="Check summary">
                  {summary}
                </p>
              </>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}

export function Snowflake() {
  return (
    <svg className={s.badge} viewBox="-48 -48 96 96" aria-hidden="true">
      <rect x="-48" y="-48" width="96" height="96" rx="24" fill="#1b4d8c" />
      <g stroke="#fff" strokeWidth="6" strokeLinecap="round">
        <line x1="0" y1="-30" x2="0" y2="30" />
        <line x1="0" y1="-30" x2="0" y2="30" transform="rotate(60)" />
        <line x1="0" y1="-30" x2="0" y2="30" transform="rotate(120)" />
      </g>
      <circle r="7" fill="#ffd34d" />
    </svg>
  );
}
