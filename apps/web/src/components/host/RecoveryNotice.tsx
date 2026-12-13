'use client';

import { WobblyPanel } from '@/components/shell/Shapes';
import styles from './lobby.module.css';

/** Laptop-only notice from the server's `hostView` when a saved game could not be restored after a restart. */
export interface RecoveryNoticeView {
  code: string;
  message: string;
}

const DISMISS = 'M2 12 L97 2 L100 88 L4 100 Z';

/**
 * P2-5 (2026-12-13): same slim bar as the Approve bar, at the top of the stage. The server writes the
 * plain-words message (no error details); Dismiss tells the server, and it also goes away by itself
 * when a new game starts.
 */
export function RecoveryNotice({ notice, onDismiss }: { notice: RecoveryNoticeView; onDismiss: () => void }) {
  return (
    <div className={`${styles.recoveryWrap} bb-pop`} key={notice.code}>
      <WobblyPanel path="bar" fill="#FFF4D6" offset={[2, 5]} className={styles.approvalBar}>
        <div className={styles.recoveryInner} role="alert" aria-live="assertive">
          <div className={styles.approvalText}>
            <p className={styles.approvalReason}>Game not restored</p>
            <p className={styles.recoveryMessage}>{notice.message}</p>
          </div>
          <button type="button" className={styles.barButton} onClick={onDismiss}>
            <svg className={styles.barButtonShape} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <path d={DISMISS} fill="#0E0F24" transform="translate(0 11)" />
              <path d={DISMISS} fill="#FFC94A" stroke="#0E0F24" strokeWidth={4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
            <span className={styles.barButtonLabel}>Dismiss</span>
          </button>
        </div>
      </WobblyPanel>
    </div>
  );
}
