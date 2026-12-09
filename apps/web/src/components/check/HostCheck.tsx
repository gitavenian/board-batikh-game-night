'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { QrCode } from '@/components/shared/QrCode';
import { hostSession, hostSignIn } from '@/lib/host-api';
import { serverUrl } from '@/lib/server-url';
import { Snowflake } from './PhoneCheck';
import s from './check.module.css';

interface Status {
  verified: number;
  connected: number;
  seen: number;
  clearedAt: number | null;
  checkUrl: string | null;
  serverTime: number;
  devices: { label: string; connected: boolean; verified: boolean; verifiedAt: number | null; lastSeen: number; failedSteps: string[]; browser: string | null; rttMs: number | null; connects: number }[];
}
const STEP_NAME: Record<string, string> = { frontend: 'page', backend: 'laptop', socket: 'live connection', roundtrip: 'messages', image: 'pictures', browser: 'browser', reconnect: 'reconnect' };

async function csrf(): Promise<string> {
  const r = await fetch(`${serverUrl()}/auth/host/session`, { credentials: 'include', cache: 'no-store' });
  return ((await r.json()) as { csrfToken?: string }).csrfToken ?? '';
}

/**
 * /hostcheck — laptop/projector side of the neutral connection check (owner 2026-12-09). Same laptop
 * host sign-in as /host (laptop only), but nothing that reveals the game: neutral heading, QR to
 * /checkphone, anonymous device labels, verified vs connected counts, simple diagnostics, Clear.
 */
export function HostCheck() {
  const [auth, setAuth] = useState<'checking' | 'in' | 'out' | 'unreachable'>('checking');
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [origin, setOrigin] = useState('');

  useEffect(() => {
    hostSession().then((r) => setAuth(!r.ok ? 'unreachable' : r.authenticated ? 'in' : 'out'));
    setOrigin(window.location.origin); // eslint-disable-line react-hooks/set-state-in-effect -- browser-only value
  }, []);

  const load = useCallback(() => {
    fetch(`${serverUrl()}/check/host/status`, { credentials: 'include', cache: 'no-store' })
      .then(async (r) => {
        if (r.status === 401) return setAuth('out');
        if (!r.ok) throw new Error(String(r.status));
        setStatus((await r.json()) as Status);
        setError(null);
      })
      .catch(() => setError('The laptop server is not answering.'));
  }, []);
  useEffect(() => {
    if (auth !== 'in') return;
    const first = setTimeout(load, 0);
    const t = setInterval(load, 2000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [auth, load]);

  async function clear() {
    if (!window.confirm('Clear all check results?')) return;
    await fetch(`${serverUrl()}/check/host/clear`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'x-csrf-token': await csrf() }, body: '{}' });
    load();
  }

  if (auth !== 'in') return <SignIn state={auth} onIn={() => setAuth('in')} />;

  const url = status?.checkUrl ?? (origin ? `${origin}/checkphone` : '');
  const local = /\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  const ago = (t: number) => {
    const sec = Math.max(0, Math.round(((status?.serverTime ?? t) - t) / 1000));
    return sec < 60 ? `${sec}s ago` : `${Math.round(sec / 60)} min ago`;
  };
  return (
    <main className={s.page}>
      <div className={s.snow} aria-hidden="true" />
      <div className={s.host} style={{ position: 'relative' }}>
        <section>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
            <Snowflake />
            <div>
              <h1 className={s.hostTitle}>Phone connection check</h1>
              <p className={s.lead}>Scan the code, keep the page open for a few seconds, and you’re done.</p>
            </div>
          </div>
          <div className={s.qrBox}>
            {url ? <QrCode value={url} className={s.qr} /> : null}
            <p className={s.url}>{url.replace(/^https?:\/\//, '')}</p>
            <p style={{ margin: '6px 0 0', fontWeight: 800, color: '#3b5478' }}>Camera → scan · or type the address</p>
          </div>
          {local ? <p className={s.err}>This address only works on this laptop. Phones need the Wi-Fi address (LAN mode, set by the host).</p> : null}
        </section>
        <section style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className={s.stats}>
            <div className={s.stat} aria-label="Ready devices">
              <span className={s.statNum}>{status?.verified ?? '–'}</span>
              <span className={s.statLabel}>ready ✓ (checked successfully)</span>
            </div>
            <div className={s.stat} aria-label="Connected devices">
              <span className={s.statNum}>{status?.connected ?? '–'}</span>
              <span className={s.statLabel}>connected right now</span>
            </div>
          </div>
          <div className={s.card} style={{ textAlign: 'left' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <b>Devices ({status?.seen ?? 0})</b>
              <button type="button" className={s.ghost} onClick={clear} disabled={!status?.seen}>
                Clear results
              </button>
            </div>
            {status && !status.devices.length ? <p className={s.lead}>No phones yet. Results appear here as phones scan the code.</p> : null}
            {status?.devices.length ? (
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Check</th>
                    <th>Now</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {status.devices.map((d) => (
                    <tr key={d.label}>
                      <td>{d.label}</td>
                      <td>{d.verified ? <span className={s.pillOk}>Ready</span> : d.failedSteps.length ? <span className={s.pillWarn}>Problem</span> : <span className={s.pillOff}>Checking…</span>}</td>
                      <td>{d.connected ? <span className={s.pillOk}>Connected</span> : <span className={s.pillOff}>Away · {ago(d.lastSeen)}</span>}</td>
                      <td style={{ color: '#c9d8f2' }}>
                        {[d.browser, d.rttMs !== null ? `${d.rttMs} ms` : null, d.failedSteps.length ? `failed: ${d.failedSteps.map((f) => STEP_NAME[f] ?? f).join(', ')}` : null, d.connects > 1 ? `${d.connects} connects` : null].filter(Boolean).join(' · ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </div>
          <div className={s.card} style={{ textAlign: 'left' }}>
            <b>If a phone fails</b>
            <ul className={s.tips}>
              <li>“laptop” failed → phone is on another Wi-Fi / mobile data, or a VPN app is on.</li>
              <li>“live connection” failed → try another browser; pause VPN / ad blocker for this Wi-Fi.</li>
              <li>“pictures” failed → content blocker or Low Data Mode.</li>
              <li>Results stay after a phone locks; “Clear results” starts over.</li>
            </ul>
          </div>
          {error ? <p className={s.err}>{error}</p> : null}
        </section>
      </div>
    </main>
  );
}

function SignIn({ state, onIn }: { state: 'checking' | 'out' | 'unreachable'; onIn: () => void }) {
  const [pass, setPass] = useState('');
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = await hostSignIn(pass);
    setPass('');
    if (!r) return onIn();
    setError(r === 'wrong' ? 'Wrong passphrase' : r === 'notThisLaptop' ? 'Only on the laptop itself' : r === 'rateLimited' ? 'Too many attempts — wait a few minutes' : 'Sign-in failed');
  }
  return (
    <main className={s.page}>
      <div className={s.snow} aria-hidden="true" />
      <form className={s.inner} onSubmit={submit} style={{ paddingTop: '12vh' }}>
        <Snowflake />
        <h1 className={s.h1}>Connection check</h1>
        <p className={s.lead}>{state === 'checking' ? 'Checking…' : state === 'unreachable' ? 'The laptop server is not running.' : 'Host sign-in (this laptop only).'}</p>
        {state === 'out' ? (
          <div className={s.card}>
            <label>
              Passphrase
              <input className={s.input} type="password" value={pass} autoComplete="current-password" autoFocus onChange={(e) => setPass(e.target.value)} />
            </label>
            {error ? <p className={s.err}>{error}</p> : null}
            <button type="submit" className={s.button} style={{ marginTop: 14, width: '100%' }} disabled={!pass}>
              Sign in
            </button>
          </div>
        ) : null}
      </form>
    </main>
  );
}
