'use client';

import { useEffect, useRef } from 'react';
import styles from './game.module.css';

/**
 * THE shared timer setting for every game's setup (owner 2026-12-10 — applies to all eight games):
 *   [ − ]  60s  [ + ]   [ ∞ No limit ]
 *  - − / + change the finite duration only (clamped to the game's range; reaching the maximum never
 *    turns into No limit);
 *  - "No limit" is its own button, usable from any value; selected = obvious (filled + ∞), − / + disabled;
 *  - tapping it again restores the previous finite duration (else the game's finite default);
 *  - the value sent is the existing authoritative setting ('noLimit' or whole seconds) — never a big number.
 * Games pass their own classes (`theme`) so the control matches their look; layout stays the same.
 * `latest()` returns the newest value including taps still on their way to the server (rapid taps).
 */
export interface TimerSettingTheme {
  row?: string;
  label?: string;
  controls?: string;
  stepBtn?: string;
  value?: string;
  noLimit?: string;
  noLimitOn?: string;
}

export function TimerSetting({
  label,
  value,
  min,
  max,
  step,
  fallback,
  latest,
  onSet,
  theme = {},
}: {
  label: string;
  /** Current value from the server ('noLimit' or seconds). */
  value: unknown;
  min: number;
  max: number;
  step: number;
  /** The game's finite default (used when there is no previous finite duration to restore). */
  fallback: number;
  latest: () => unknown;
  onSet: (value: number | 'noLimit') => void;
  theme?: TimerSettingTheme;
}) {
  const unlimited = value === 'noLimit';
  const lastFinite = useRef<number | null>(null);
  useEffect(() => {
    if (typeof value === 'number') lastFinite.current = value;
  }, [value]);
  const stepBy = (delta: number) => {
    const v = latest();
    if (v === 'noLimit' || typeof v !== 'number') return;
    const n = Math.min(max, Math.max(min, v + delta));
    if (n !== v) onSet(n);
  };
  const toggle = () => {
    const v = latest();
    if (v === 'noLimit') {
      const back = lastFinite.current;
      onSet(typeof back === 'number' && back >= min && back <= max ? back : fallback);
    } else {
      if (typeof v === 'number') lastFinite.current = v;
      onSet('noLimit');
    }
  };
  const n = typeof value === 'number' ? value : null;
  return (
    <div className={`${styles.timerSetting} ${theme.row ?? ''}`}>
      <span className={`${styles.timerSettingLabel} ${theme.label ?? ''}`}>{label}</span>
      <span className={`${styles.timerSettingControls} ${theme.controls ?? ''}`}>
        <button type="button" className={`${styles.timerSettingBtn} ${theme.stepBtn ?? ''}`} aria-label={`Less ${label}`} disabled={unlimited || (n !== null && n <= min)} onClick={() => stepBy(-step)}>
          −
        </button>
        <b className={`${styles.timerSettingValue} ${theme.value ?? ''}`} aria-live="polite">
          {unlimited ? '∞' : `${n ?? ''}s`}
        </b>
        <button type="button" className={`${styles.timerSettingBtn} ${theme.stepBtn ?? ''}`} aria-label={`More ${label}`} disabled={unlimited || (n !== null && n >= max)} onClick={() => stepBy(step)}>
          +
        </button>
        <button
          type="button"
          className={`${styles.timerSettingNoLimit} ${theme.noLimit ?? ''} ${unlimited ? `${styles.timerSettingNoLimitOn} ${theme.noLimitOn ?? ''}` : ''}`}
          aria-pressed={unlimited}
          aria-label={`No limit for ${label}`}
          onClick={toggle}
        >
          {unlimited ? '∞ No limit' : 'No limit'}
        </button>
      </span>
    </div>
  );
}
