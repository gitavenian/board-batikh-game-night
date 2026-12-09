'use client';

import type { GameKey } from '@board-batikh/shared';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { GAME_THEMES, ThemedBackground } from '@/components/games/themes';
import { WobblyPanel } from '@/components/shell/Shapes';
import { useModal } from '@/components/shell/useModal';
import styles from './play.module.css';

/**
 * Phone page: background + brand line + content. `game` = the game whose own look applies (owner
 * correction 2026-12-09: from setup on, every phone shows the selected game's background, not the
 * Christmas scene); null = the shared night scene.
 */
export function PhoneFrame({ children, menu, docked = false, hideBrand = false, game = null }: { children: ReactNode; menu?: ReactNode; docked?: boolean; hideBrand?: boolean; game?: GameKey | null }) {
  const theme = game ? GAME_THEMES[game] : undefined;
  return (
    <div className={`${styles.page} ${docked ? styles.pageDocked : ''} ${theme?.phoneClass ?? ''}`} data-game={game ?? undefined}>
      <ThemedBackground game={game} variant="phone" />
      <div className={styles.column}>
        <div className={styles.brandRow} hidden={hideBrand}>
          {/* eslint-disable-next-line @next/next/no-img-element -- static local artwork */}
          <img className={styles.brandLogo} src="/images/brand/logo-sticker.png" alt="Board Batikh logo" />
          <p className={styles.brandName} data-part="brand-name">
            Board Batikh
          </p>
        </div>
        {menu}
        {children}
      </div>
    </div>
  );
}

export function PhoneTitle({ children }: { children: ReactNode }) {
  return <h1 className={styles.title}>{children}</h1>;
}

export function PhoneLead({ children }: { children: ReactNode }) {
  return <p className={styles.lead}>{children}</p>;
}

/** Navy info card with an offset outline (WaitApproval / TakeOver boards). */
export function InfoCard({ title, children, tilt = 0 }: { title: ReactNode; children?: ReactNode; tilt?: number }) {
  return (
    <WobblyPanel path="card" fill="#16155E" stroke={4} offset={[1.2, 2.4]} className={styles.infoCard} style={{ transform: tilt ? `rotate(${tilt}deg)` : undefined }}>
      <div className={styles.infoInner}>
        <p className={styles.infoTitle}>{title}</p>
        {children ? <p className={styles.infoText}>{children}</p> : null}
      </div>
    </WobblyPanel>
  );
}

const SHAPES = {
  a: 'M2 12 L97 2 L100 88 L4 100 Z',
  b: 'M4 4 L98 10 L96 98 L1 90 Z',
  c: 'M3 6 L99 2 L97 94 L1 98 Z',
} as const;

/** Phone hand-cut button (Shape B): full width, 16px top/bottom padding, Nunito 800 20px. */
export function PhoneButton({
  label,
  sub,
  fill,
  ink = '#0E0F24',
  shape = 'a',
  className,
  ...rest
}: { label: ReactNode; sub?: ReactNode; fill: string; ink?: string; shape?: keyof typeof SHAPES } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return (
    <button type="button" {...rest} className={`${styles.button} ${className ?? ''}`}>
      <svg className={styles.buttonShape} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={SHAPES[shape]} fill="#0E0F24" transform="translate(0 10)" />
        <path d={SHAPES[shape]} fill={fill} stroke="#0E0F24" strokeWidth={4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className={styles.buttonText} style={{ color: ink }}>
        <span>{label}</span>
        {sub ? <span className={styles.buttonSub}>{sub}</span> : null}
      </span>
    </button>
  );
}

/** The 48×48 phone ⚙️ (16px from the top-right corner — ux-ui.md tokens). */
export function GearButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className={styles.gear} aria-label="Phone menu" onClick={onClick}>
      <svg className={styles.buttonShape} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="M6 10 L94 4 L98 92 L2 96 Z" fill="#0E0F24" transform="translate(0 10)" />
        <path d="M6 10 L94 4 L98 92 L2 96 Z" fill="#F4F7FF" stroke="#0E0F24" strokeWidth={4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#0E0F24" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ position: 'relative' }} aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
      </svg>
    </button>
  );
}

/** Bottom sheet (phone menu, confirmations) — motion.md `.bb-sheet`. */
/**
 * MODAL bottom sheet (menu, confirmations): dims and locks the page behind it, keeps focus inside,
 * Escape / tapping outside = onClose. Its own content scrolls when taller than the screen. Slides up
 * from the bottom and back down when closing; the dim fades with it (owner review 2026-12-08).
 */
export function Sheet({ title, children, onClose, closing = false }: { title: string; children: ReactNode; onClose: () => void; closing?: boolean }) {
  const ref = useModal<HTMLDivElement>(onClose);
  return (
    <div className={`${styles.sheetDim} ${closing ? styles.sheetDimClosing : ''}`} onClick={onClose}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`${styles.sheet} ${closing ? styles.sheetClosing : ''}`} onClick={(e) => e.stopPropagation()}>
        <p className={styles.sheetTitle}>{title}</p>
        {children}
      </div>
    </div>
  );
}

/**
 * NON-BLOCKING card docked at the bottom (e.g. "Another phone wants to play as you"): no dim, no
 * scroll lock, focus is not taken — the page behind stays scrollable and usable. Announced politely.
 */
export function Dock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.dockWrap}>
      <section className={`${styles.sheet} ${styles.dock} bb-sheet`} role="region" aria-label={title} aria-live="polite">
        <p className={styles.sheetTitle}>{title}</p>
        {children}
      </section>
    </div>
  );
}
