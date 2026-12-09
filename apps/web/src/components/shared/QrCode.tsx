'use client';

import QRCode from 'qrcode';
import { useMemo } from 'react';

/** The bare QR code (also used by the disconnect overlay's rejoin code). */
export function QrCode({ value, className }: { value: string; className?: string }) {
  const qr = useMemo(() => QRCode.create(value || ' ', { errorCorrectionLevel: 'M' }), [value]);
  const n = qr.modules.size;
  const cells: string[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.modules.get(x, y)) cells.push(`M${x} ${y}h1v1h-1z`);
  return (
    <svg className={className} viewBox={`-1 -1 ${n + 2} ${n + 2}`} role="img" aria-label="QR code to join" shapeRendering="crispEdges">
      <rect x={-1} y={-1} width={n + 2} height={n + 2} fill="#FFFFFF" />
      <path d={cells.join('')} fill="#0E0F24" />
    </svg>
  );
}
