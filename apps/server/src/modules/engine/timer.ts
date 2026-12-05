import type { TimerView } from '@board-batikh/shared';

/**
 * Phase timer (design.md Topic 6 + 8). Pure and JSON-serializable.
 *  - 'none'    : no timer (e.g. picking from options — the game waits)
 *  - 'noLimit' : the "No limit" setting — ends when everyone submits / role holder taps
 *  - 'running' : absolute end time; devices count down themselves
 *  - 'paused'  : remaining time kept
 */
export type TimerState =
  | { kind: 'none' }
  | { kind: 'noLimit' }
  | { kind: 'running'; endsAt: number }
  | { kind: 'paused'; remainingMs: number };

/** A phase's timer setting: milliseconds, 'noLimit', or null (no timer). */
export type TimerSetting = number | 'noLimit' | null;

export function startTimer(setting: TimerSetting, now: number): TimerState {
  if (setting === null) return { kind: 'none' };
  if (setting === 'noLimit') return { kind: 'noLimit' };
  if (!Number.isFinite(setting) || setting <= 0) throw new Error(`Invalid timer duration ${setting}`);
  return { kind: 'running', endsAt: now + setting };
}

export function remainingMs(timer: TimerState, now: number): number | null {
  if (timer.kind === 'running') return Math.max(0, timer.endsAt - now);
  if (timer.kind === 'paused') return timer.remainingMs;
  return null;
}

export function isExpired(timer: TimerState, now: number): boolean {
  return timer.kind === 'running' && now >= timer.endsAt;
}

export function pauseTimer(timer: TimerState, now: number): TimerState {
  if (timer.kind !== 'running') return timer;
  return { kind: 'paused', remainingMs: Math.max(0, timer.endsAt - now) };
}

export function resumeTimer(timer: TimerState, now: number): TimerState {
  if (timer.kind !== 'paused') return timer;
  return { kind: 'running', endsAt: now + timer.remainingMs };
}

/** Adds time to a running or paused timer; other timers are unchanged. */
export function addTime(timer: TimerState, ms: number): TimerState {
  if (timer.kind === 'running') return { kind: 'running', endsAt: timer.endsAt + ms };
  if (timer.kind === 'paused') return { kind: 'paused', remainingMs: timer.remainingMs + ms };
  return timer;
}

export function timerToView(timer: TimerState, now: number, canAddTime: boolean): TimerView {
  switch (timer.kind) {
    case 'none':
      return { kind: 'none' };
    case 'noLimit':
      return { kind: 'noLimit' };
    case 'running':
      return { kind: 'running', endsAt: timer.endsAt, serverNow: now, canAddTime };
    case 'paused':
      return { kind: 'paused', remainingMs: timer.remainingMs, canAddTime };
  }
}
