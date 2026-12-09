import type { CSSProperties, ReactNode } from 'react';
import styles from './shell.module.css';

/** Shape C · blobby badge / chip (join-order #, "7 / 9", small tags). Path from the approved boards. */
const BLOB = 'M10 20 C 25 0 80 -2 94 14 C 102 28 102 74 92 88 C 76 102 22 102 8 86 C -2 72 -2 34 10 20 Z';

export function BlobBadge({ children, fill, ink = '#FFFFFF', stroke = 4, shadow = false, style, className }: { children: ReactNode; fill: string; ink?: string; stroke?: number; shadow?: boolean; style?: CSSProperties; className?: string }) {
  return (
    <span className={`${styles.blob} ${className ?? ''}`} style={{ color: ink, ...style }}>
      <svg className={styles.shapeSvg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {shadow ? <path d={BLOB} fill="#0E0F24" transform="translate(0 12)" /> : null}
        <path d={BLOB} fill={fill} stroke="#0E0F24" strokeWidth={stroke} vectorEffect="non-scaling-stroke" />
      </svg>
      <span className={styles.shapeContent}>{children}</span>
    </span>
  );
}

/** Wobbly offset-outline panels used on the lobby boards (QR card, "Who's here?", banners, bars). */
export const PANEL_PATHS = {
  qr: 'M1.5 2 Q 50 0 99 1.2 Q 100 50 98.6 99 Q 50 100 0.6 98.4 Q 0 50 1.5 2 Z',
  who: 'M0.8 1.6 Q 50 0 99.4 0.8 Q 100 50 99 99 Q 50 100 0.4 98.8 Q 0 50 0.8 1.6 Z',
  banner: 'M0.6 6 Q 50 0 99.6 3 Q 100 50 99 96 Q 50 100 0.2 94 Q 0 50 0.6 6 Z',
  bar: 'M1.4 4 Q 50 0 99 2 Q 100 50 98.4 98 Q 50 100 0.6 96 Q 0 50 1.4 4 Z',
  card: 'M2 3 Q 50 0 98 2 Q 100 50 99 97 Q 50 100 1 98 Q 0 50 2 3 Z',
} as const;

/**
 * Offset-outline game-card panel (ux-ui.md shape A family; owner review 2026-12-08: slightly rounded,
 * outlined game-card corners, still cartoon — not a generic dashboard). The fill sits in place and
 * the dark outline is printed a little out of place (offset in % of the panel, as on the boards).
 * Corner radius: --panel-radius (18 px projector, 12 px phones). `path` is kept for call sites.
 */
export function WobblyPanel({
  path,
  fill,
  offset = [1, 1.4],
  stroke = 6,
  className,
  style,
  children,
}: {
  path: keyof typeof PANEL_PATHS;
  fill: string;
  offset?: [number, number];
  stroke?: number;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div className={`${styles.wobbly} ${className ?? ''}`} style={style} data-shape={path}>
      <span className={styles.panelFill} style={{ background: fill }} aria-hidden="true" />
      <span className={styles.panelOutline} style={{ borderWidth: stroke, transform: `translate(${offset[0]}%, ${offset[1]}%)` }} aria-hidden="true" />
      <div className={styles.shapeContent}>{children}</div>
    </div>
  );
}
