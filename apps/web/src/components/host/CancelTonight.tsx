'use client';

import { HandCutButton } from '@/components/shell/HandCutButton';
import { OffsetPanel } from '@/components/shell/OffsetPanel';
import { useModal } from '@/components/shell/useModal';
import hostStyles from './host.module.css';
import styles from './lobby.module.css';

/**
 * "Back" from the lobby (owner decision 2026-12-08): asks first, then cancels tonight on the server —
 * allowed only while no game has been played; joined phones are signed out and their sessions removed.
 */
export function CancelTonight({ isTest, joined, busy, error, onConfirm, onKeep }: { isTest: boolean; joined: number; busy: boolean; error: string | null; onConfirm: () => void; onKeep: () => void }) {
  // Real confirmation: focus stays inside, Escape = Keep it open (the safe choice).
  const ref = useModal<HTMLDivElement>(busy ? undefined : onKeep);
  return (
    <div ref={ref} className={styles.dim} role="dialog" aria-modal="true" aria-labelledby="cancel-tonight-title">
      <div className="bb-pop">
        <OffsetPanel width={980}>
          <div className={hostStyles.statusPanel}>
            <h2 id="cancel-tonight-title" className={hostStyles.panelTitle}>
              Cancel tonight?
            </h2>
            <p className={hostStyles.panelText}>
              This {isTest ? 'test' : 'real'} night is removed. Nothing is saved{joined > 0 ? `, and ${joined === 1 ? 'the joined phone is' : `all ${joined} joined phones are`} signed out` : ''}. You can start again.
            </p>
            <div className={hostStyles.panelActions}>
              <HandCutButton label="Keep it open" fill="#FFF4D6" ink="#0E0F24" shape="b" tilt={-1} size="large" disabled={busy} onClick={onKeep} autoFocus />
              <HandCutButton label={busy ? 'Cancelling…' : 'Yes, cancel tonight'} fill="#E8302E" ink="#FFFFFF" shape="c" tilt={1} size="large" disabled={busy} onClick={onConfirm} />
            </div>
            <p className={hostStyles.panelError} role="alert" aria-live="assertive">
              {error ?? ' '}
            </p>
          </div>
        </OffsetPanel>
      </div>
    </div>
  );
}
