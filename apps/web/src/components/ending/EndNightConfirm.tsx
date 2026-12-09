'use client';

import { StageOverlay } from '@/components/shell/StageOverlay';
import { useModal } from '@/components/shell/useModal';
import styles from './ending.module.css';

/** Laptop · "End the night?" (screens/endnight/EndNight-Confirm.html): asks first, says what gets saved. */
export function EndNightConfirm({ games, isTest, busy, closing, onEnd, onNotYet }: { games: number; isTest: boolean; busy: boolean; closing: boolean; onEnd: () => void; onNotYet: () => void }) {
  const ref = useModal<HTMLDivElement>(busy ? undefined : onNotYet);
  return (
    <StageOverlay backdrop="dim" closing={closing} layer={200}>
      <div ref={ref} className={`${styles.confirm} ${closing ? styles.confirmClosing : ''}`} role="dialog" aria-modal="true" aria-labelledby="end-night-title">
        <h2 id="end-night-title" className={styles.confirmTitle}>
          End the night?{" "}
          <svg width="56" height="56" viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: "middle" }}>
            <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="#FFF4D6" stroke="#0E0F24" strokeWidth="1.6" />
          </svg>
        </h2>
        <p className={styles.confirmText}>
          {isTest
            ? 'Shows the summary on every screen. This is a test night: no winners or stickers are saved. This can’t be undone.'
            : 'Shows the summary on every screen and saves tonight’s winners and stickers. This can’t be undone.'}
        </p>
        <button type="button" className={`${styles.confirmAction} ${styles.confirmEnd}`} disabled={busy} onClick={onEnd}>
          <b>{busy ? 'Ending…' : 'End night'}</b>
          <span>
            {games} game{games === 1 ? '' : 's'} played · {isTest ? 'show summary' : 'save and show summary'}
          </span>
        </button>
        <button type="button" className={`${styles.confirmAction} ${styles.confirmNo}`} disabled={busy} onClick={onNotYet} data-autofocus>
          <b>Not yet</b>
          <span>Back to the night</span>
        </button>
      </div>
    </StageOverlay>
  );
}
