'use client';

import { msLeft, useNow } from './useServerClock';
import styles from './game.module.css';

/** The approved 3…2…1 (everyone submitted / Next tapped): big number over everything, from the server's end time. */
export function Countdown({ endsAt, serverNow, receivedAt, size }: { endsAt: number; serverNow: number; receivedAt: number; size: 'projector' | 'phone' }) {
  const now = useNow(true, 100);
  const left = msLeft(endsAt, serverNow, receivedAt, now);
  const n = Math.max(1, Math.ceil(left / 1000));
  return (
    <div className={`${styles.countdown} ${size === 'projector' ? styles.countdownBig : ''}`} role="status" aria-live="assertive">
      <span key={n} className={styles.countdownNumber}>
        {n}
      </span>
    </div>
  );
}
