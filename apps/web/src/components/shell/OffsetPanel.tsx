import type { ReactNode } from 'react';
import styles from './shell.module.css';

/**
 * Shape A · offset outline (ux-ui.md): a big panel whose outline is printed slightly out of place —
 * the dark outline layer is drawn shifted behind the filled panel. Slightly rounded game-card
 * corners (--panel-radius; owner review 2026-12-08).
 */
export function OffsetPanel({ children, width, fill = '#16155E' }: { children: ReactNode; width?: number; fill?: string }) {
  return (
    <div className={styles.offsetPanel} style={{ width }}>
      <span className={styles.offsetBehind} aria-hidden="true" />
      <span className={styles.offsetFill} style={{ background: fill }} aria-hidden="true" />
      <div className={styles.offsetContent}>{children}</div>
    </div>
  );
}
