import type { CSSProperties } from 'react';
import styles from './shell.module.css';

/**
 * Shared background (ux-ui.md "Background scene", 2026-12-02): the owner's Christmas night scene as
 * one image filling the WHOLE window (cover, anchored at the bottom so the trees, cottage and snow
 * hills always sit on the bottom edge), with falling snow over the full window. Projector ≈ 40
 * flakes, phones ≈ 16 and the right-hand part of the scene (trees + cottage) — motion.md / ux-ui.md.
 * Positions are deterministic so server and browser render the same markup. Reduced motion hides
 * the snow.
 */
function flakes(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    left: ((i * 173) % 1920) / 19.2,
    size: 5 + (i % 4) * 2,
    fall: 10 + (i % 7),
    delay: -((i * 1.9) % 11),
  }));
}
const PROJECTOR = flakes(40);
const PHONE = flakes(16);

export function NightScene({ variant = 'projector' }: { variant?: 'projector' | 'phone' }) {
  const list = variant === 'phone' ? PHONE : PROJECTOR;
  return (
    <div className={styles.scene} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- static local artwork */}
      <img className={`${styles.sceneImage} ${variant === 'phone' ? styles.scenePhone : ''}`} src="/images/brand/scene.svg" alt="" />
      {list.map((f, i) => (
        <span
          key={i}
          className={styles.flake}
          style={{ left: `${f.left}%`, width: f.size, height: f.size, '--fall': `${f.fall}s`, '--delay': `${f.delay}s` } as CSSProperties}
        />
      ))}
    </div>
  );
}
