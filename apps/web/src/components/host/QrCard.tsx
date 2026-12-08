'use client';

import QRCode from 'qrcode';
import { useMemo } from 'react';
import { WobblyPanel } from '@/components/shell/Shapes';
import styles from './lobby.module.css';

/**
 * QR card (Lobby board): generated at runtime from the join address (never a screenshot pattern —
 * FINAL_HANDOFF_AUDIT). Laptop mode keeps the server on this laptop (no LAN yet), so the address is
 * this browser's own origin + /play.
 */
export function QrCard({ joinUrl }: { joinUrl: string }) {
  const qr = useMemo(() => QRCode.create(joinUrl, { errorCorrectionLevel: 'M' }), [joinUrl]);
  const n = qr.modules.size;
  const cells: string[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.modules.get(x, y)) cells.push(`M${x} ${y}h1v1h-1z`);
  const display = joinUrl.replace(/^https?:\/\//, '');

  return (
    <WobblyPanel path="qr" fill="#FFF4D6" offset={[2, 1.7]} className={styles.qrCard}>
      <div className={styles.qrInner}>
        <svg className={styles.qr} viewBox={`-1 -1 ${n + 2} ${n + 2}`} role="img" aria-label="QR code to join" shapeRendering="crispEdges">
          <rect x={-1} y={-1} width={n + 2} height={n + 2} fill="#FFFFFF" />
          <path d={cells.join('')} fill="#0E0F24" />
        </svg>
        <p className={styles.scan}>Scan to join!</p>
        <p className={styles.orOpen}>
          or open <span className={styles.address}>{display}</span>
        </p>
      </div>
    </WobblyPanel>
  );
}
