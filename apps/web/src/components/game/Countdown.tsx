'use client';

import { createPortal } from 'react-dom';
import { StageOverlay } from '@/components/shell/StageOverlay';
import { msLeft, useNow } from './useServerClock';
import styles from './game.module.css';

/**
 * The shared "everyone submitted" 3…2…1 (motion.md: the screen dims → "EVERYONE'S IN!" → 3·2·1 with a
 * ring; phones show "Here we go"). Owner correction 2026-12-09: a proper overlay on BOTH devices with
 * the background visibly dimmed — on the projector over the whole window, on phones over the whole
 * screen (portalled to <body>, above the game's docks). Driven by the server's end time. It appears
 * only for the all-submitted transition; manual Next transitions are immediate (no countdown).
 */
export function Countdown({ endsAt, serverNow, receivedAt, size }: { endsAt: number; serverNow: number; receivedAt: number; size: 'projector' | 'phone' }) {
  const now = useNow(true, 100);
  const left = msLeft(endsAt, serverNow, receivedAt, now);
  const n = Math.max(1, Math.ceil(left / 1000));
  const body = (
    <div className={`${styles.countdown} ${size === 'projector' ? styles.countdownBig : styles.countdownPhone}`} role="status" aria-live="assertive">
      <span className={styles.countdownLead}>{size === 'projector' ? 'Everyone’s in!' : 'Here we go'}</span>
      <span className={styles.countdownRing}>
        <span key={n} className={styles.countdownNumber}>
          {n}
        </span>
      </span>
    </div>
  );
  if (size === 'projector') {
    return (
      <StageOverlay backdrop="dim" layer={110}>
        {body}
      </StageOverlay>
    );
  }
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={styles.countdownScrim}>
      {body}
    </div>,
    document.body,
  );
}
