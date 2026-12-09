'use client';

import { Crown } from '@/components/game/Crown';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { PersonalSummary } from './types';
import styles from './ending.module.css';

/**
 * Phone · personal end-of-night summary (screens/endnight/EndNight-Phone.html + Phone-None.html):
 * your stickers tonight with game names (or "No stickers tonight · Next time!"), "Night champion!" if
 * it's you, then "Thanks for playing". No rank.
 */
export function PhoneNightSummary({ summary, onDone }: { summary: PersonalSummary; onDone: () => void }) {
  const me = summary.me;
  return (
    <div className={styles.phone}>
      <span className={styles.phoneAvatar}>
        <Avatar name={me.name} color={me.color} photoUrl={me.photoUrl} size={120} outline={4} />
        {summary.champion ? <Crown width={64} style={{ position: 'absolute', right: -14, top: -30, transform: 'rotate(35deg)' }} /> : null}
        {/* owner 2026-12-09: the champion's phone shows the configured Night champion sticker (test nights too — nothing is saved) */}
        {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
        {summary.champion && photoSrc(summary.championStickerUrl) ? <img className={styles.phoneChampSticker} src={photoSrc(summary.championStickerUrl)!} alt="Night champion sticker" width={74} height={74} /> : null}
      </span>
      <h1 className={styles.phoneTitle}>{summary.champion ? 'Night champion!' : `Good game, ${me.name}!`}</h1>
      <p className={styles.phoneLead}>{summary.wins ? `You won ${summary.wins} game${summary.wins === 1 ? '' : 's'} tonight` : 'No stickers tonight · Next time!'}</p>
      {summary.stickers.length ? (
        <ul className={styles.phoneList}>
          {summary.stickers.map((s) => {
            const src = photoSrc(s.stickerUrl);
            return (
              <li key={s.gameKey}>
                {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
                {src ? <img src={src} alt="" width={60} height={60} /> : null}
                <span>
                  {s.gameName}
                  {s.count > 1 ? ` ×${s.count}` : ''}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className={styles.phoneThanks}>Thanks for playing</p>
      <button type="button" className={styles.phoneDone} onClick={onDone}>
        Back to the start
      </button>
    </div>
  );
}
