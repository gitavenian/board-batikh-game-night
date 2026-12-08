'use client';

import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import styles from './shell.module.css';

/**
 * Shape B · hand-cut wobbly button (ux-ui.md): uneven corners, small tilt, thick dark outline,
 * solid fill and a hard drop shadow. Sizes to its content with 16px top/bottom padding; the
 * subtitle keeps an 8px (projector) gap under the label. Shapes follow the approved export.
 */
const SHAPES = {
  a: 'M2 8 L97 2 L100 92 L3 98 Z',
  b: 'M3 3 L98 9 L96 97 L1 93 Z',
  c: 'M1 4 L99 1 L97 96 L3 99 Z',
} as const;

export interface HandCutButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  label: ReactNode;
  subtitle?: ReactNode;
  fill: string;
  ink: string;
  subtitleInk?: string;
  shape?: keyof typeof SHAPES;
  /** Degrees; the approved boards use ±1.5. */
  tilt?: number;
  width?: number;
  size?: 'hero' | 'large';
}

export function HandCutButton({ label, subtitle, fill, ink, subtitleInk, shape = 'a', tilt = 0, width, size = 'hero', className, style, ...rest }: HandCutButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={`${styles.handCut} ${size === 'large' ? styles.handCutLarge : ''} ${className ?? ''}`}
      style={{ ...style, width, '--tilt': `${tilt}deg` } as CSSProperties}
    >
      <svg className={styles.handCutShape} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className={styles.handCutShadow} d={SHAPES[shape]} transform="translate(0 5)" />
        <path d={SHAPES[shape]} fill={fill} stroke="#0E0F24" strokeWidth={6} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className={styles.handCutText} style={{ color: ink }}>
        <span className={styles.handCutLabel}>{label}</span>
        {subtitle ? (
          <span className={styles.handCutSubtitle} style={{ color: subtitleInk ?? ink }}>
            {subtitle}
          </span>
        ) : null}
      </span>
    </button>
  );
}
