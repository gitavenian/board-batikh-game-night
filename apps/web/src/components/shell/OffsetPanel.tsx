import type { ReactNode } from 'react';
import styles from './shell.module.css';

/**
 * Shape A · offset outline (ux-ui.md): a big panel whose outline is printed slightly out of place —
 * the dark outline layer is drawn shifted behind the filled panel.
 */
export function OffsetPanel({ children, width, fill = '#16155E' }: { children: ReactNode; width?: number; fill?: string }) {
  return (
    <div className={styles.offsetPanel} style={{ width }}>
      <svg className={styles.offsetShape} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="M1 3 L99 1 L98 98 L2 99 Z" fill="none" stroke="#0E0F24" strokeWidth={6} vectorEffect="non-scaling-stroke" transform="translate(1.2 2.4)" />
        <path d="M2 2 L98 3 L99 97 L1 98 Z" fill={fill} stroke="#0E0F24" strokeWidth={6} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className={styles.offsetContent}>{children}</div>
    </div>
  );
}
