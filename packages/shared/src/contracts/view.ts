import type { PublicPlayer } from '../types/player';
import type { TimerView } from './timer';

/** Which kind of device a view is for (design.md Topic 7). */
export const VIEW_AUDIENCES = ['projector', 'player'] as const;
export type ViewAudience = (typeof VIEW_AUDIENCES)[number];

/** Shared overlay state shown on top of any game (pause / disconnect / countdown). */
export type OverlayView =
  | { kind: 'none' }
  /** contentExhausted: no valid round can proceed — only the laptop host can continue (skip round / end game). */
  | { kind: 'paused'; reason: 'host' | 'settingsOpen' | 'crashRecovery' | 'contentExhausted' }
  | {
      kind: 'disconnected';
      playerId: string;
      /** Set when the missing player held a key role. */
      roleHolder: boolean;
    }
  | { kind: 'countdown'; endsAt: number; serverNow: number };

/**
 * One `view` message = everything a device should show right now.
 * `game` is the game-specific part, produced by the server per audience; secrets are only
 * ever placed in the view of the device allowed to see them.
 */
export interface ViewMessage<TGameView = unknown> {
  audience: ViewAudience;
  /** Monotonic per-device sequence so a device can drop stale views. */
  seq: number;
  screen: 'connecting' | 'lobby' | 'menu' | 'setup' | 'game' | 'winner' | 'nightSummary';
  players: PublicPlayer[];
  /** This device's own player; `names` (all three) only in the lobby / menu, for ⚙️ Rename. */
  you?: { playerId: string; score?: number; isAdmin: boolean; names?: { en: string; ar: string | null; hy: string | null } };
  timer: TimerView;
  overlay: OverlayView;
  game?: TGameView;
}
