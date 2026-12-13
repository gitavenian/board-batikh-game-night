'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { hostSignIn, hostSignOut } from '@/lib/host-api';
import { adminSession, api } from '@/lib/admin-api';
import { CloudPage } from './CloudPage';
import { GamesPage } from './GamesPage';
import { HistoryPage } from './HistoryPage';
import { ImportPage } from './ImportPage';
import { NightsPage } from './NightsPage';
import { PacksPage } from './PacksPage';
import { confirmDiscardCard } from './unsaved';
import { PlayersPage } from './PlayersPage';
import { errText, Icons, ToastHost } from './ui';
import s from './admin.module.css';

export interface Overview {
  database: { kind: 'synthetic' | 'real' | 'test'; name: string };
  mode: 'laptop' | 'cloud';
  night: { open: boolean; isTest?: boolean; ending?: boolean };
  translation: { provider: string | null; automatic: boolean; note: string };
  cloud: { configured: boolean; note: string };
  backups: { location: string | null; problem: string | null };
}

const PAGES = [
  { key: 'players', label: 'Players', icon: Icons.players },
  { key: 'packs', label: 'Packs & cards', icon: Icons.packs },
  { key: 'import', label: 'Excel import', icon: Icons.import },
  { key: 'games', label: 'Games & stickers', icon: Icons.games },
  { key: 'seen', label: 'Seen & asked', icon: Icons.seen },
  { key: 'nights', label: 'Nights', icon: Icons.nights },
  { key: 'cloud', label: 'Cloud', icon: Icons.cloud },
] as const;
type PageKey = (typeof PAGES)[number]['key'];

const fromHash = (): PageKey => {
  const h = typeof window === 'undefined' ? '' : window.location.hash.slice(1).split('/')[0];
  return (PAGES.find((p) => p.key === h)?.key ?? 'players') as PageKey;
};

/**
 * Laptop /admin (approved boards screens/admin/*): clean management dashboard — navy sidebar with
 * the seven sections, warm off-white page, white panels, right-side drawers. Same host sign-in as
 * /host (laptop only); the designated admin PLAYER has no access through their phone.
 */
export function AdminApp() {
  const [auth, setAuth] = useState<'checking' | 'in' | 'out' | 'unreachable'>('checking');
  const [page, setPage] = useState<PageKey>(fromHash);
  const [overview, setOverview] = useState<Overview | null>(null);

  const check = useCallback(() => {
    adminSession().then((r) => setAuth(r === null ? 'unreachable' : r.authenticated ? 'in' : 'out'));
  }, []);

  useEffect(() => {
    check();
    const onHash = () => setPage(fromHash());
    const onOut = () => setAuth('out');
    window.addEventListener('hashchange', onHash);
    window.addEventListener('bb-admin-signed-out', onOut);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('bb-admin-signed-out', onOut);
    };
  }, [check]);

  const refreshOverview = useCallback(() => {
    api.get<Overview>('/admin/overview').then(setOverview).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (auth !== 'in') return;
    refreshOverview();
    const t = setInterval(refreshOverview, 15_000);
    return () => clearInterval(t);
  }, [auth, refreshOverview]);

  const go = (key: PageKey) => {
    if (key !== page && !confirmDiscardCard()) return;
    window.history.replaceState(null, '', `#${key}`);
    setPage(key);
  };

  if (auth !== 'in') {
    return (
      <div className={s.root}>
        <SignIn state={auth} onSignedIn={() => check()} />
      </div>
    );
  }

  const db = overview?.database;
  return (
    <ToastHost>
      <div className={s.root}>
        <nav className={s.side} aria-label="Admin sections">
          <div className={s.brand}>
            {/* eslint-disable-next-line @next/next/no-img-element -- local brand art */}
            <img src="/images/brand/logo-sticker.png" alt="" width={44} height={44} onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} />
            <span>
              <span className={s.brandName}>Board Batikh</span>
              <span className={s.brandTag}>ADMIN</span>
            </span>
          </div>
          {PAGES.map((p) => (
            <button key={p.key} type="button" className={`${s.nav} ${page === p.key ? s.navOn : ''}`} aria-current={page === p.key ? 'page' : undefined} onClick={() => go(p.key)}>
              <p.icon />
              {p.label}
            </button>
          ))}
          <div className={s.sideFoot}>
            <div>
              {db?.kind === 'real' ? 'Laptop database' : db?.kind === 'synthetic' ? 'Synthetic test database' : 'Test database'} · <span className={s.mono} style={{ color: '#B7C3EE' }}>{db?.name ?? '…'}</span>
            </div>
            <div>
              <span className={`${s.dot} ${overview?.night.open ? s.dotWarn : ''}`} />
              {overview?.night.open ? `A ${overview.night.isTest ? 'test' : 'real'} night is open` : 'No night open'}
            </div>
            <div>
              <span className={`${s.dot} ${s.dotOff}`} />
              Auto-translate: not set up
            </div>
            <div>
              <span className={`${s.dot} ${s.dotOff}`} />
              Cloud: not set up
            </div>
            <button type="button" className={s.signOut} onClick={() => void hostSignOut().then(() => setAuth('out'))}>
              Sign out
            </button>
          </div>
        </nav>
        <main className={s.main}>
          <div key={page} className={s.pageIn}>
            {page === 'players' ? <PlayersPage overview={overview} /> : null}
            {page === 'packs' ? <PacksPage onImport={() => go('import')} /> : null}
            {page === 'import' ? <ImportPage overview={overview} /> : null}
            {page === 'games' ? <GamesPage /> : null}
            {page === 'seen' ? <HistoryPage overview={overview} /> : null}
            {page === 'nights' ? <NightsPage /> : null}
            {page === 'cloud' ? <CloudPage overview={overview} /> : null}
          </div>
        </main>
      </div>
    </ToastHost>
  );
}

function SignIn({ state, onSignedIn }: { state: 'checking' | 'out' | 'unreachable'; onSignedIn: () => void }) {
  const [pass, setPass] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await hostSignIn(pass);
      setPass('');
      if (!r) return onSignedIn();
      setError({ wrong: 'Wrong passphrase', rateLimited: 'Too many attempts — wait a few minutes', notConfigured: 'Sign-in is not set up on this laptop', notThisLaptop: 'Admin only works on the laptop itself', unreachable: 'The game server is not reachable', unknown: 'Sign-in failed' }[r] ?? 'Sign-in failed');
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={s.signin}>
      <form className={`${s.panel} ${s.signinBox}`} onSubmit={submit}>
        <h1 className={s.title} style={{ fontSize: 32 }}>
          Board Batikh <span style={{ color: '#E8302E' }}>Admin</span>
        </h1>
        <p className={s.sub}>{state === 'checking' ? 'Checking…' : state === 'unreachable' ? 'The game server is not reachable — start it, then reload.' : 'Laptop only · same passphrase as the host screen'}</p>
        {state === 'out' ? (
          <>
            <label className={s.field} style={{ marginTop: 20 }}>
              <span className={s.label}>Passphrase</span>
              <input className={s.input} type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} autoFocus />
            </label>
            {error ? (
              <p className={s.error} role="alert">
                {error}
              </p>
            ) : null}
            <button type="submit" className={s.btnRed} style={{ marginTop: 16, width: '100%' }} disabled={busy || !pass}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </>
        ) : null}
      </form>
    </div>
  );
}
