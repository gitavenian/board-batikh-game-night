import type { OverlayView, PublicPlayer, TimerView } from '@board-batikh/shared';

/** Engine parts of a game view (server: modules/engine/views.ts). */
export interface ProjectorEngine {
  phaseId: string;
  submitted: string[];
  editing: string[];
  finished: { winners: string[]; cancelled: boolean; reason: string } | null;
}
export interface PlayerEngine extends Omit<ProjectorEngine, 'submitted' | 'editing'> {
  inGame: boolean;
  submitted: boolean;
  /** Public ✓ list (join order) — e.g. the CAH judge sees who has played. */
  submittedIds?: string[];
  yourSubmission?: unknown;
  yourDraft?: unknown;
  editing: boolean;
  canEdit: boolean;
  canNext: boolean;
  canResume: boolean;
  canChooseDisconnect: boolean;
}
export interface OverlayPlayer {
  id: string;
  name: string;
  color: string;
  photoUrl: string | null;
  pronoun: 'he' | 'she' | null;
}
export interface HostGameInfo {
  gameKey: string;
  test: boolean;
  paused: string | null;
  disconnected: boolean;
  finished: boolean;
  target: number | null;
  scores: { scoreKey: string; members: string[]; score: number }[];
  leaders: string[];
  phaseId?: string;
  /** Live timer editing (2026-12-14); null when the game is over. */
  manage?: { canSkip: boolean; canEnd: boolean; canAddTime: boolean; addTimeSeconds: number; timers: { key: string; label: string; value: number | 'noLimit'; min: number; max: number; step: number; allowNoLimit: boolean }[] } | null;
}
export interface GameScreenView<E> {
  seq: number;
  screen: string;
  players: PublicPlayer[];
  you?: { playerId: string; score?: number };
  timer: TimerView;
  overlay: OverlayView;
  game?: { engine?: E; game?: unknown; gameKey?: string; test?: boolean; overlayPlayer?: OverlayPlayer | null; hostGame?: HostGameInfo | null };
}
