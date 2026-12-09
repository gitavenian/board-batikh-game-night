'use client';

import { useState } from 'react';
import { StageOverlay } from '@/components/shell/StageOverlay';
import { useModal } from '@/components/shell/useModal';
import { usePresence } from '@/components/shell/usePresence';
import { QrCode } from './QrCard';
import styles from './screens.module.css';

/**
 * Late joiners (owner decision 2026-12-09): a small QR button on the game menu opens a large,
 * scannable QR of the current join address. Joining itself is unchanged — the phone still picks its
 * avatar and a new device still needs the laptop's approval.
 */
export function LateJoinQr({ joinUrl }: { joinUrl: string }) {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open, 220);
  return (
    <>
      <button type="button" className={styles.qrButton} aria-label="Show the join QR code" aria-haspopup="dialog" disabled={!joinUrl} onClick={() => setOpen(true)}>
        <QrGlyph />
      </button>
      {presence.mounted ? <JoinQrOverlay joinUrl={joinUrl} closing={presence.closing} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function JoinQrOverlay({ joinUrl, closing, onClose }: { joinUrl: string; closing: boolean; onClose: () => void }) {
  const ref = useModal<HTMLDivElement>(onClose);
  return (
    <StageOverlay backdrop="dim" closing={closing} layer={200} onBackdrop={onClose}>
      <div ref={ref} className={`${styles.joinQrBox} ${closing ? styles.joinQrClosing : ''}`} role="dialog" aria-modal="true" aria-labelledby="join-qr-title">
        <h2 id="join-qr-title" className={styles.joinQrTitle}>
          Joining late? Scan to join!
        </h2>
        <QrCode value={joinUrl} className={styles.joinQr} />
        <p className={styles.joinQrAddress}>
          or open <span>{joinUrl.replace(/^https?:\/\//, '')}</span>
        </p>
        <button type="button" className={styles.joinQrClose} onClick={onClose} data-autofocus>
          Close
        </button>
      </div>
    </StageOverlay>
  );
}

function QrGlyph() {
  return (
    <svg width="34" height="34" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="#0E0F24" strokeWidth="2.2" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 20h2M20 14v2" />
    </svg>
  );
}
