'use client';

import type { PublicPlayer } from '@board-batikh/shared';
import { useEffect } from 'react';
import { Avatar } from '@/components/shell/Avatar';
import { StageOverlay } from '@/components/shell/StageOverlay';
import { SignalBars } from './icons';
import styles from './check.module.css';

/** design.md Topic 10 defaults: 4 bars < 80 ms · 3 < 150 · 2 < 300 · 1 above · 0 = offline. */
export const SIGNAL_THRESHOLDS_MS = [80, 150, 300] as const;
const REFRESH_MS = 2000;

export function barsFor(delayMs: number | null): number {
  if (delayMs === null) return 0;
  const [a, b, c] = SIGNAL_THRESHOLDS_MS;
  return delayMs < a ? 4 : delayMs < b ? 3 : delayMs < c ? 2 : 1;
}

export interface ConnectionReport {
  measuredAt: number;
  rows: { playerId: string; delayMs: number | null }[];
}

/**
 * Laptop · Connection check (screens/join/Host-ConnectionCheck.html; laptop-only clean dashboard
 * style): every joined phone's round-trip time to the server, measured again every 2 seconds while
 * this screen is open. Players who joined but have no phone connected show as Offline.
 */
export function ConnectionCheck({ players, report, isTest, joinUrl, closing = false, onMeasure, onBack }: { players: PublicPlayer[]; report: ConnectionReport | null; isTest: boolean; joinUrl: string; closing?: boolean; onMeasure: () => void; onBack: () => void }) {
  useEffect(() => {
    onMeasure();
    const t = setInterval(onMeasure, REFRESH_MS);
    return () => clearInterval(t);
  }, [onMeasure]);

  const delay = new Map((report?.rows ?? []).map((r) => [r.playerId, r.delayMs]));
  const rows = players.map((p) => {
    const d = delay.get(p.id) ?? null;
    const bars = barsFor(d);
    const status = bars === 0 ? 'Offline' : bars >= 3 ? 'Good' : 'Slow';
    return { p, d, bars, status };
  });
  const connected = rows.filter((r) => r.bars > 0);
  const avg = connected.length ? Math.round(connected.reduce((n, r) => n + (r.d ?? 0), 0) / connected.length) : null;
  const attention = rows.filter((r) => r.status !== 'Good').length;
  const address = joinUrl.replace(/^https?:\/\//, '').replace(/\/play$/, '');

  return (
    <StageOverlay backdrop="light" closing={closing}>
    <div className={`${styles.page} ${closing ? styles.pageClosing : ''}`}>
      <header className={styles.bar}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static local artwork */}
        <img src="/images/brand/logo-sticker.png" alt="" className={styles.logo} />
        <span className={styles.brand}>Board Batikh</span>
        <span className={styles.barRight}>
          {isTest ? 'Test night' : 'Real night'} · {address}
        </span>
      </header>
      <main className={styles.main}>
        <div className={styles.titleRow}>
          <div>
            <h1 className={styles.title}>Connection check</h1>
            <p className={styles.sub}>Each phone is pinged every 2 seconds · do this before the first game</p>
          </div>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={onMeasure}>
              Test again
            </button>
            <button type="button" className={styles.primary} onClick={onBack} autoFocus>
              Back to lobby
            </button>
          </div>
        </div>
        <div className={styles.cards}>
          <div className={styles.card}>
            <span className={styles.cardLabel}>Connected</span>
            <span className={styles.cardValue}>
              {connected.length} / {players.length}
            </span>
          </div>
          <div className={styles.card}>
            <span className={styles.cardLabel}>Average delay</span>
            <span className={styles.cardValue}>{avg === null ? '—' : `${avg} ms`}</span>
          </div>
          <div className={styles.card}>
            <span className={styles.cardLabel}>Needs attention</span>
            <span className={`${styles.cardValue} ${attention ? styles.bad : ''}`}>{attention}</span>
          </div>
        </div>
        <div className={styles.table} role="table" aria-label="Phones">
          <div className={`${styles.row} ${styles.headRow}`} role="row">
            <span role="columnheader">Player</span>
            <span role="columnheader">Signal</span>
            <span role="columnheader">Delay</span>
            <span role="columnheader">Status</span>
            <span role="columnheader">Note</span>
          </div>
          <div className={styles.rows}>
            {rows.map(({ p, d, bars, status }) => (
              <div key={p.id} className={styles.row} role="row">
                <span className={styles.who} role="cell">
                  <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={42} outline={2} muted={bars === 0} />
                  {p.name}
                </span>
                <span role="cell">
                  <SignalBars bars={bars} color={bars >= 3 ? '#22A45D' : '#F2B33D'} />
                </span>
                <span role="cell">{d === null ? '—' : `${d} ms`}</span>
                <span role="cell">
                  <span className={`${styles.chip} ${status === 'Good' ? styles.good : status === 'Slow' ? styles.slow : styles.off}`}>{status}</span>
                </span>
                <span role="cell" className={styles.note}>
                  {status === 'Slow' ? 'Slow — move closer to the router' : status === 'Offline' ? 'Not connected yet' : '—'}
                </span>
              </div>
            ))}
            {rows.length === 0 ? <p className={styles.empty}>Nobody has joined yet.</p> : null}
          </div>
        </div>
      </main>
    </div>
    </StageOverlay>
  );
}
