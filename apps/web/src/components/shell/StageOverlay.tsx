'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './overlay.module.css';

/** The projector stage's current scale (ProjectorStage provides it). */
export const StageScaleContext = createContext(1);

/**
 * A layer over the WHOLE window (owner review 2026-12-08: dimming / blur must also cover the sides
 * outside the 1920×1080 stage). The backdrop fills the window; the content is placed on a second,
 * identically scaled stage, so it keeps the board's 1920×1080 positions. The backdrop fades in and
 * out (motion.md --dur-fast); `closing` plays the exit.
 */
export function StageOverlay({ children, closing = false, backdrop = 'dim', onBackdrop, layer = 100 }: { children: ReactNode; closing?: boolean; backdrop?: 'dim' | 'blur' | 'light' | 'none'; onBackdrop?: () => void; /** z-order: 100 game overlays · 120 laptop ⚙️ · 200 laptop dialogs (drawer, popups) */ layer?: number }) {
  const scale = useContext(StageScaleContext);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={`${styles.overlay} ${closing ? styles.closing : ''} ${backdrop === 'none' ? styles.passThrough : ''}`} style={{ zIndex: layer }}>
      <div className={`${styles.backdrop} ${styles[backdrop]}`} onClick={onBackdrop} aria-hidden="true" />
      <div className={styles.stage} style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
