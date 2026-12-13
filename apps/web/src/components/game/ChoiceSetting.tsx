'use client';

import styles from './game.module.css';

/**
 * Shared chip choice for setup screens (owner 2026-12-13): e.g. the periodic scoreboard frequency or the Sounds Fishy
 * game length. Chips wrap on small phones; the selected chip is filled with the game's --sc-accent colour; the full
 * focus ring stays visible (chips keep a gap larger than the ring).
 */
export function ChoiceSetting({ label, value, options, onSet, hint, className }: { label: string; value: unknown; options: readonly (readonly [string | number, string])[]; onSet: (v: string | number) => void; hint?: string; className?: string }) {
  return (
    <div className={`${styles.setChoiceRow} ${className ?? ''}`}>
      <span className={styles.setChoiceLabel}>{label}</span>
      <span className={styles.setChoiceChips} role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => {
          const on = String(value) === String(v);
          return (
            <button key={String(v)} type="button" role="radio" aria-checked={on} className={`${styles.setChoiceChip} ${on ? styles.setChoiceOn : ''}`} onClick={() => onSet(v)}>
              {text}
            </button>
          );
        })}
      </span>
      {hint ? <span className={styles.setChoiceHint}>{hint}</span> : null}
    </div>
  );
}

export const SCOREBOARD_CHOICES_HALF = [
  ['1', 'Every round'],
  ['2', 'Every 2'],
  ['3', 'Every 3'],
  ['4', 'Every 4'],
  ['5', 'Every 5'],
  ['half', 'Halfway'],
  ['never', 'Never'],
] as const;
export const SCOREBOARD_CHOICES = SCOREBOARD_CHOICES_HALF.filter(([v]) => v !== 'half');

/** Projector setup summary text for the scoreboard setting. */
export function scoreboardLabel(v: unknown): string {
  if (v === 'half') return 'Halfway';
  if (v === 'never') return 'Never (Score Check only)';
  if (v === '1') return 'After every round';
  return `Every ${String(v ?? '4')} rounds`;
}
