'use client';

import { useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PublicPlayer } from '@board-batikh/shared';
import { Avatar } from '@/components/shell/Avatar';
import { StageScaleContext } from '@/components/shell/StageOverlay';
import styles from './game.module.css';

const SC_VARS = ['--sc-panel', '--sc-ink', '--sc-accent', '--sc-row', '--sc-title-font', '--sc-dim'] as const;

/**
 * SYS-UI-01 (owner 2026-12-16): the Score Check dim covers the WHOLE projector window — decorative backgrounds and
 * the side areas outside the 1920×1080 stage included — while the panel stays centred on an identically scaled
 * stage. The layer is portalled to the window, so the game's own --sc-* colours and font are copied from an anchor
 * inside the game (each game keeps its identity).
 */
function WindowOverlay({ label, children }: { label: string; children: ReactNode }) {
  const scale = useContext(StageScaleContext);
  const anchor = useRef<HTMLSpanElement>(null);
  const [vars, setVars] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const el = anchor.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const v: Record<string, string> = { fontFamily: cs.fontFamily, color: cs.color };
    for (const k of SC_VARS) {
      const x = cs.getPropertyValue(k).trim();
      if (x) v[k] = x;
    }
    setVars(v as CSSProperties);
  }, []);
  return (
    <>
      <span ref={anchor} hidden data-sc-anchor="" />
      {vars && typeof document !== 'undefined'
        ? createPortal(
            <div className={styles.scWindow} style={vars} role="dialog" aria-label={label} data-anchor="" data-sc-window="">
              <div className={styles.scWindowStage} style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
                <div className={styles.scScreen}>{children}</div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/**
 * Score Check (owner correction 2026-12-13). Phone: the current role holder toggles the standings on the projector
 * while the round result stays (never advances the game). Projector: the current overall standings as an overlay on
 * the result (or as the periodic standings screen). Colours / fonts come from the game's own CSS variables
 * (--sc-panel, --sc-ink, --sc-accent, --sc-title-font, --sc-row) so each game keeps its identity.
 */
export function ScoreCheckButton({ can, open, onToggle, className, disabled }: { can: boolean; open: boolean; onToggle: (open: boolean) => void; className?: string; disabled?: boolean }) {
  if (!can) return null;
  return (
    <button type="button" className={className} aria-pressed={open} disabled={disabled} onClick={() => onToggle(!open)}>
      {open ? 'Close scores' : 'Score Check'}
    </button>
  );
}

/** Dense ranks (1, 1, 2 …) by score, highest first. */
export function rankStandings(standings: Record<string, number>): { id: string; score: number; rank: number }[] {
  const order = Object.entries(standings).sort((a, b) => b[1] - a[1]);
  const out: { id: string; score: number; rank: number }[] = [];
  order.forEach(([id, score], i) => out.push({ id, score, rank: i > 0 && score === out[i - 1]!.score ? out[i - 1]!.rank : (out[i - 1]?.rank ?? 0) + 1 }));
  return out;
}

export function ScoreCheckPanel({ players, standings, title = 'Score Check', note, overlay = true, className }: { players: PublicPlayer[]; standings: Record<string, number>; title?: string; note?: string; overlay?: boolean; className?: string }) {
  const map = new Map(players.map((p) => [p.id, p]));
  const rows = rankStandings(standings);
  const max = Math.max(1, ...rows.map((r) => r.score));
  const dense = rows.length > 6;
  const panel = (
      <div className={`${styles.scPanel} ${overlay ? (className ?? '') : ''}`}>
        <h2 className={styles.scTitle}>{title}</h2>
        {note ? <p className={styles.scNote}>{note}</p> : null}
        <ol className={`${styles.scList} ${dense ? styles.scDense : ''}`}>
          {rows.map((r) => {
            const p = map.get(r.id);
            return (
              <li key={r.id} className={`${styles.scRow} ${r.rank === 1 ? styles.scTop : ''}`}>
                <span className={styles.scRank}>{r.rank}</span>
                {p ? <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={dense ? 44 : 56} outline={3} /> : <span />}
                <span className={styles.scName}>{p?.name ?? 'Someone'}</span>
                <span className={styles.scBar} aria-hidden="true">
                  <i style={{ width: `${Math.max(3, (r.score / max) * 100)}%` }} />
                </span>
                <b className={styles.scScore}>{r.score.toLocaleString('en-US')}</b>
              </li>
            );
          })}
        </ol>
      </div>
  );
  if (overlay) return <WindowOverlay label={title}>{panel}</WindowOverlay>;
  return (
    <div className={`${styles.scScreen} ${className ?? ''}`} role="dialog" aria-label={title} data-anchor="">
      {panel}
    </div>
  );
}
