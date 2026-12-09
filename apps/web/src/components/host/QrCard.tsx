'use client';

import { QrCode } from '@/components/shared/QrCode';
import { WobblyPanel } from '@/components/shell/Shapes';
import styles from './lobby.module.css';

/**
 * QR card (Lobby board): generated at runtime from the join address (never a screenshot pattern —
 * FINAL_HANDOFF_AUDIT). Laptop mode keeps the server on this laptop (no LAN yet), so the address is
 * this browser's own origin + /play.
 */
export { QrCode };

export function QrCard({ joinUrl }: { joinUrl: string }) {
  const display = joinUrl.replace(/^https?:\/\//, '');

  return (
    <WobblyPanel path="qr" fill="#FFF4D6" offset={[2, 1.7]} className={styles.qrCard}>
      <div className={styles.qrInner}>
        <QrCode value={joinUrl} className={styles.qr} />
        <p className={styles.scan}>Scan to join!</p>
        <p className={styles.orOpen}>
          or open <span className={styles.address}>{display}</span>
        </p>
      </div>
    </WobblyPanel>
  );
}
