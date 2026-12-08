import styles from './shell.module.css';

/**
 * Logo (cream sticker outline on dark backgrounds) + "Christmas Game Night" kicker + the
 * "Board Batikh" title in Lilita One with the dark stroke and red drop shadow (Start board).
 */
export function BrandTitle({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`${styles.brand} ${compact ? styles.brandCompact : ''}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- static local artwork */}
      <img className={styles.logo} src="/images/brand/logo-sticker.png" alt="Board Batikh logo" />
      <p className={styles.kicker}>Christmas Game Night</p>
      <h1 className={styles.title}>Board Batikh</h1>
    </div>
  );
}
