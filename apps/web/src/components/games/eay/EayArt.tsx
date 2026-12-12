'use client';

import type { PublicPlayer } from '@board-batikh/shared';
import type { CSSProperties, ReactNode } from 'react';
import { Avatar } from '@/components/shell/Avatar';
import s from './eay.module.css';

/**
 * Enough About You · art (ux-ui.md "Enough About You", boards screens/eay/*): a cork evidence board in a wooden
 * frame with fairy lights along the top (behind content), manila case files, pinned lined index cards with
 * typewriter text, players as pinned polaroids with marker names, double-ringed inked rubber stamps (red LIE,
 * green TRUTH, CASE CLOSED) placed on a card's corner/edge — never over the text. SVG only, no emoji.
 */

export const EAY = { cork: '#b98a5a', frame: '#5b3a22', manila: '#f1dfae', ink: '#2a211b', red: '#c8202f', green: '#1f8a4c', paper: '#fbf7ee' } as const;

const BULBS = ['#e74c3c', '#f1c40f', '#2ecc71', '#5dade2', '#f78fb3'];

/** Fairy lights along the top edge (decorative, behind content; motion.md `.bb-twinkle` 2 s, 0.3 s offsets). */
export function FairyLights({ count = 22 }: { count?: number }) {
  return (
    <div className={s.lights} aria-hidden="true">
      <svg className={s.wire} viewBox="0 0 1000 40" preserveAspectRatio="none">
        <path d="M0 6 Q125 34 250 8 T500 8 T750 8 T1000 6" fill="none" stroke="#1d3b22" strokeWidth="2.5" />
      </svg>
      {Array.from({ length: count }, (_, i) => (
        <i key={i} className={s.bulb} style={{ left: `${(i + 0.5) * (100 / count)}%`, top: `${10 + Math.round(Math.abs(Math.sin((i / count) * Math.PI * 4)) * 14)}px`, background: BULBS[i % BULBS.length], animationDelay: `${(i % 5) * 0.3}s` }} />
      ))}
    </div>
  );
}

export function EayBackdrop({ variant }: { variant: 'projector' | 'phone' }) {
  return (
    <div className={`${s.backdrop} ${variant === 'phone' ? s.backdropPhone : ''}`} aria-hidden="true">
      <div className={s.cork} />
      <div className={s.frame} />
      <FairyLights count={variant === 'phone' ? 8 : 22} />
    </div>
  );
}

export function Pin({ color = EAY.red, style }: { color?: string; style?: CSSProperties }) {
  return <i className={s.pin} style={{ background: `radial-gradient(circle at 35% 30%, #fff8 0 18%, ${color} 22% 100%)`, ...style }} aria-hidden="true" />;
}

/** Double-ringed rubber stamp with an inked texture (LIE red · TRUTH green · CASE CLOSED). */
export function Stamp({ kind, className, style }: { kind: 'lie' | 'truth' | 'closed' | 'true'; className?: string; style?: CSSProperties }) {
  const label = kind === 'lie' ? 'LIE' : kind === 'truth' ? 'TRUTH' : kind === 'true' ? 'TRUE' : 'CASE CLOSED';
  return (
    <span className={`${s.stamp} ${kind === 'lie' || kind === 'closed' ? s.stampRed : s.stampGreen} ${className ?? ''}`} style={style} role="img" aria-label={label}>
      {label}
    </span>
  );
}

/** A pinned polaroid of a player with their name in marker on the white bottom strip. */
export function Polaroid({ player, size = 150, tilt = 0, pin = '#2e6db4', children, className, style }: { player: PublicPlayer | undefined; size?: number; tilt?: number; pin?: string; children?: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={`${s.polaroid} ${className ?? ''}`} style={{ width: size + 18, transform: `rotate(${tilt}deg)`, ...style }}>
      <Pin color={pin} style={{ top: -8 }} />
      <div className={s.polaroidPhoto} style={{ width: size, height: size }}>
        {player ? <Avatar name={player.name} color={player.color} photoUrl={player.photoUrl} size={size} outline={0} /> : null}
      </div>
      <b className={s.polaroidName} style={{ fontSize: Math.max(14, Math.round(size / 6.5)) }}>
        {player?.name ?? '…'}
      </b>
      {children}
    </div>
  );
}

/** A pinned, lined index card with typewriter text (answers, statements, questions on phones). */
export function IndexCard({ children, num, pin = EAY.red, tilt = 0, className, style, dir }: { children: ReactNode; num?: string; pin?: string; tilt?: number; className?: string; style?: CSSProperties; dir?: 'ltr' | 'rtl' }) {
  return (
    <div className={`${s.index} ${className ?? ''}`} style={{ transform: tilt ? `rotate(${tilt}deg)` : undefined, ...style }}>
      <Pin color={pin} />
      {num ? <span className={s.indexNum}>{num}</span> : null}
      <div className={s.indexText} dir={dir ?? 'auto'}>
        {children}
      </div>
    </div>
  );
}

export function Icon({ name, size = 22 }: { name: 'bulb' | 'phone' | 'mic' | 'target' | 'mask' | 'clock' | 'check' | 'arrowL' | 'arrowR'; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (name) {
    case 'bulb':
      return (
        <svg {...p}>
          <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V17h5.2v-1.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" />
        </svg>
      );
    case 'phone':
      return (
        <svg {...p}>
          <rect x="7" y="2.5" width="10" height="19" rx="2.2" />
          <path d="M11 18.5h2" />
        </svg>
      );
    case 'mic':
      return (
        <svg {...p}>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" />
        </svg>
      );
    case 'target':
      return (
        <svg {...p}>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="4.5" />
          <circle cx="12" cy="12" r="1" fill="currentColor" />
        </svg>
      );
    case 'mask':
      return (
        <svg {...p}>
          <path d="M3 8c3-2 15-2 18 0-.3 5-3 8-6 8-1.6 0-2.2-2-3-2s-1.4 2-3 2c-3 0-5.7-3-6-8z" />
          <circle cx="8.5" cy="10" r="1.4" fill="currentColor" />
          <circle cx="15.5" cy="10" r="1.4" fill="currentColor" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...p}>
          <circle cx="12" cy="13" r="8" />
          <path d="M12 9v4l2 2M9 2h6" />
        </svg>
      );
    case 'check':
      return (
        <svg {...p}>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      );
    case 'arrowL':
      return (
        <svg {...p}>
          <path d="M15 5l-7 7 7 7" />
        </svg>
      );
    case 'arrowR':
      return (
        <svg {...p}>
          <path d="M9 5l7 7-7 7" />
        </svg>
      );
  }
}
