'use client';

import { BrandTitle } from '@/components/shell/BrandTitle';
import { HandCutButton } from '@/components/shell/HandCutButton';
import { OffsetPanel } from '@/components/shell/OffsetPanel';
import styles from './host.module.css';

/** Simple shell states: connecting and server unreachable. */
export function HostStatus({ kind, onRetry }: { kind: 'connecting' | 'unreachable'; onRetry?: () => void }) {
  return (
    <div className={`${styles.content} bb-screen-enter`}>
      <BrandTitle compact />
      {kind === 'connecting' ? (
        <p className={styles.statusLine} role="status">
          Connecting…
        </p>
      ) : (
        <OffsetPanel width={900}>
          <div className={styles.statusPanel}>
            <h2 className={styles.panelTitle}>Can’t reach the game server</h2>
            <p className={styles.panelText}>Start the server on this laptop, then try again.</p>
            <HandCutButton label="Try again" fill="#FFC94A" ink="#0E0F24" shape="c" tilt={-1} size="large" onClick={onRetry} />
          </div>
        </OffsetPanel>
      )}
    </div>
  );
}
