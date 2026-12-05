/**
 * Timer as it travels inside a `view` (design.md Topic 8):
 * an absolute end time (+ paused / remaining). Devices count down themselves.
 */
export type TimerView =
  | { kind: 'none' }
  | { kind: 'noLimit' }
  | {
      kind: 'running';
      /** Server epoch ms when the phase ends. */
      endsAt: number;
      /** Server epoch ms when this view was produced, for clock-offset correction. */
      serverNow: number;
      canAddTime: boolean;
    }
  | {
      kind: 'paused';
      remainingMs: number;
      canAddTime: boolean;
    };
