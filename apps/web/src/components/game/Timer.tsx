'use client';

import type { TimerView } from '@board-batikh/shared';
import { formatClock, msLeft, useNow } from './useServerClock';
import styles from './game.module.css';

/** Seconds left for any timer view (null = no timer). */
export function useTimerLeft(timer: TimerView | undefined, receivedAt: number): { ms: number | null; paused: boolean } {
  const running = timer?.kind === 'running';
  const now = useNow(running);
  if (!timer || timer.kind === 'none' || timer.kind === 'noLimit') return { ms: null, paused: false };
  if (timer.kind === 'paused') return { ms: timer.remainingMs, paused: true };
  return { ms: msLeft(timer.endsAt, timer.serverNow, receivedAt, now), paused: false };
}

/**
 * Shared timer chip (projector + phones). Server deadline based; shows the kept time while paused;
 * warns in the last 10 s (motion.md bb-timer-warn, off with reduced motion). Nothing for "no limit".
 */
export function TimerChip({ timer, receivedAt, size = 'phone' }: { timer: TimerView | undefined; receivedAt: number; size?: 'phone' | 'projector' }) {
  const { ms, paused } = useTimerLeft(timer, receivedAt);
  if (ms === null) return null;
  const warn = !paused && ms <= 10_000 && ms > 0;
  return (
    <span className={`${styles.timer} ${size === 'projector' ? styles.timerBig : ''} ${warn ? styles.timerWarn : ''} ${paused ? styles.timerPaused : ''}`} role="timer" aria-live="off">
      <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9v4l2.5 2M9 2h6" />
      </svg>
      {formatClock(ms)}
      {paused ? <span className={styles.timerNote}> · kept</span> : null}
    </span>
  );
}

/**
 * Shared +30s rule (owner 2026-12-13): +30s exists only for a finite (running or paused) timer the server allows
 * to extend. No limit / no timer / already used → callers render NO +30s control at all (never a disabled one).
 */
export function canAddTime(timer: TimerView | undefined): boolean {
  return !!timer && (timer.kind === 'running' || timer.kind === 'paused') && timer.canAddTime;
}
