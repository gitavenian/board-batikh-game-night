'use client';

import { Avatar } from '@/components/shell/Avatar';
import { WobblyPanel } from '@/components/shell/Shapes';
import { photoSrc } from '@/lib/photo';
import type { ScoreboardView } from '@/lib/view-types';
import { PhoneButton } from './PhoneParts';
import styles from './phone2.module.css';

/**
 * Phone · Scoreboard showing (screens/score/Score-Phone.html): the board is on the big screen; any
 * phone switches Tonight / All-time or hides it; "your spot" = this player's rank + wins + stickers.
 */
export function PhoneScoreboard({ board, me, onTab, onHide }: { board: ScoreboardView; me: { id: string; name: string; color: string; photoUrl: string | null }; onTab: (tab: 'tonight' | 'allTime') => void; onHide: () => void }) {
  const tonight = board.tab === 'tonight';
  const row = board.rows.find((r) => r.playerId === me.id);
  return (
    <div className={`${styles.score} bb-phone-enter`}>
      <h1 className={styles.scoreTitle}>Scoreboard is on the screen</h1>
      <p className={styles.scoreLead}>Switch tabs or hide it from here. Any phone can do the same.</p>
      <div className={styles.tabs} role="tablist">
        <button type="button" role="tab" aria-selected={tonight} className={`${styles.tab} ${tonight ? styles.tabOn : ''}`} onClick={() => onTab('tonight')}>
          Tonight
        </button>
        <button type="button" role="tab" aria-selected={!tonight} className={`${styles.tab} ${!tonight ? styles.tabOn : ''}`} onClick={() => onTab('allTime')}>
          All-time
        </button>
      </div>
      <WobblyPanel path="card" fill="#16155E" stroke={4} offset={[1.2, 2.4]} className={styles.spot}>
        <div className={styles.spotInner}>
          <p className={styles.spotLabel}>{tonight ? 'Your spot tonight' : 'Your spot all-time'}</p>
          <div className={styles.spotRow}>
            <Avatar name={me.name} color={me.color} photoUrl={me.photoUrl} size={64} outline={3} />
            <span className={styles.spotRank}>{row ? `#${row.rank}` : '—'}</span>
          </div>
          <p className={styles.spotLine}>
            {row ? `${row.wins} win${row.wins === 1 ? '' : 's'}` : <span className={styles.spotEmpty}>{tonight ? 'No wins yet tonight' : 'No wins yet'}</span>}
          </p>
          {/* SYS-UI-02 (owner 2026-12-16): stickers wrap inside the panel (narrow phones, several wins, long game names) */}
          {row?.stickers.length ? (
            <ul className={styles.spotStickers}>
              {row.stickers.map((s) => {
                const g = board.games[s.gameKey];
                const src = photoSrc(g?.stickerUrl ?? null);
                return (
                  <li key={s.gameKey} className={styles.spotSticker}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
                    {src ? <img src={src} alt="" width={22} height={22} /> : null}
                    <span>
                      {g?.name ?? s.gameKey}
                      {s.count > 1 ? ` ×${s.count}` : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </WobblyPanel>
      <div className={styles.bottom}>
        <PhoneButton label="Hide scoreboard" fill="#E8302E" ink="#FFFFFF" onClick={onHide} />
      </div>
    </div>
  );
}
