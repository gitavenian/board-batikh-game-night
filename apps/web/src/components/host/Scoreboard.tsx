'use client';

import type { ReactNode } from 'react';
import { Avatar } from '@/components/shell/Avatar';
import { StageOverlay } from '@/components/shell/StageOverlay';
import { WobblyPanel } from '@/components/shell/Shapes';
import { photoSrc } from '@/lib/photo';
import type { ScoreboardView } from '@/lib/view-types';
import styles from './screens.module.css';

const MEDAL = ['#FFC94A', '#E6EAF5', '#F2B48A'];

/** Sticker icons with ×count (each game's custom sticker; the game name when no sticker exists). */
export function Stickers({ board, stickers, size }: { board: ScoreboardView; stickers: { gameKey: string; count: number }[]; size: number }) {
  return (
    <span className={styles.stickers}>
      {stickers.map((s) => {
        const g = board.games[s.gameKey];
        const src = photoSrc(g?.stickerUrl ?? null);
        return (
          <span key={s.gameKey} className={styles.sticker} title={g?.name ?? s.gameKey}>
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image
              <img src={src} alt={g?.name ?? s.gameKey} width={size} height={size} />
            ) : (
              <span className={styles.stickerName}>{g?.name ?? s.gameKey}</span>
            )}
            {s.count > 1 ? <span className={styles.stickerCount}>×{s.count}</span> : null}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Projector · Lobby scoreboard (screens/score/Score-Tonight.html + Score-AllTime.html): big panel
 * over the dimmed night scene; Tonight / All-time tabs (switched from any phone); ranked rows with
 * rank blob (gold / silver / bronze for #1–#3), avatar, name, stickers, wins; ties share a rank;
 * players without wins in one line at the bottom. All-time counts ended REAL nights only.
 */
export function Scoreboard({ board, closing = false, children }: { board: ScoreboardView; closing?: boolean; children?: ReactNode }) {
  const tonight = board.tab === 'tonight';
  const compact = board.rows.length > 6;
  const subtitle = tonight
    ? `${board.gamesTonight ?? 0} game${board.gamesTonight === 1 ? '' : 's'} played tonight`
    : `Since the first night · ${board.nights ?? 0} night${board.nights === 1 ? '' : 's'}`;
  const empty = tonight ? 'No winners yet tonight — pick a game!' : 'No saved real nights yet — test nights never count here.';
  return (
    <StageOverlay backdrop="dim" closing={closing}>
      <div className={`${styles.scoreLayer} ${closing ? styles.scoreClosing : ''}`} role="region" aria-label="Scoreboard">
      <header className={styles.scoreHeader}>
        <h1 className={styles.bigTitle}>Scoreboard</h1>
        <div className={styles.scoreTabs} aria-hidden="true">
          <span className={`${styles.scoreTab} ${tonight ? styles.scoreTabOn : ''}`}>Tonight</span>
          <span className={`${styles.scoreTab} ${!tonight ? styles.scoreTabOn : ''}`}>All-time</span>
        </div>
      </header>
      <WobblyPanel path="who" fill="#16155E" className={styles.scorePanel}>
        <div className={styles.scoreInner}>
          <div className={styles.scoreTop}>
            <span>{subtitle}</span>
            <span>{tonight ? 'wins tonight' : 'total wins'}</span>
          </div>
          {board.rows.length ? (
          <ol className={`${styles.scoreRows} ${compact ? styles.scoreRowsCompact : ''}`}>
            {board.rows.map((r, i) => (
              <li key={r.playerId} className={`${styles.scoreRow} ${i === 0 ? styles.scoreRowTop : ''}`}>
                <span className={styles.rank} style={{ background: MEDAL[r.rank - 1] ?? '#2A3480', color: r.rank <= 3 ? '#0E0F24' : '#F4F7FF' }}>
                  {r.rank}
                </span>
                <Avatar name={r.name} color={r.color} photoUrl={r.photoUrl} size={compact ? 56 : 76} outline={4} />
                <span className={styles.scoreName}>{r.name}</span>
                <Stickers board={board} stickers={r.stickers} size={compact ? 52 : 68} />
                <span className={styles.scoreWins}>{r.wins}</span>
              </li>
            ))}
          </ol>
          ) : null}
          {board.rows.length === 0 ? <p className={styles.scoreEmpty}>{empty}</p> : null}
          {board.noWins.length ? (
            <div className={styles.noWins}>
              <span className={styles.noWinsLabel}>{tonight ? 'No wins yet tonight' : 'No wins yet'}</span>
              {board.noWins.map((p) => (
                <span key={p.playerId} className={styles.noWinsPlayer}>
                  <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={40} outline={3} />
                  {p.name}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </WobblyPanel>
      </div>
      {children}
    </StageOverlay>
  );
}
