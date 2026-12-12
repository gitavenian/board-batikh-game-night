'use client';

import type { PublicPlayer } from '@board-batikh/shared';
import { Avatar } from '@/components/shell/Avatar';
import styles from './game.module.css';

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
  return (
    <div className={`${overlay ? styles.scOverlay : styles.scScreen} ${className ?? ''}`} role="dialog" aria-label={title} data-anchor="">
      <div className={styles.scPanel}>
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
    </div>
  );
}
