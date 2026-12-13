import type { RejectionCode } from '@board-batikh/shared';

/** A refused command: the code shown on that device (+ optional short machine-readable detail). */
export type Refusal = { code: RejectionCode; message?: string } | null;

/** What the /play gateway hands to the gameplay layer (all calls come from AUTHENTICATED active sessions). */
export interface PlayBridge {
  /** A gameplay / lobby command from the active player `playerId`. */
  gameplay(playerId: string, event: string, body: unknown): Promise<Refusal>;
  /** "Leave tonight": true when it was handled through the running game (clean leave, role passes on). */
  leaveNight(playerId: string): Promise<boolean>;
  /** A socket of this player became (in)active — feeds lobby readiness and disconnect handling. */
  presence(playerId: string, online: boolean): void;
  /** True while this player is in the running game (rename is only allowed in the lobby / menu). */
  isInGame(playerId: string): boolean;
  /** Membership / identity changed — views must be republished. */
  changed(): void;
}

export type HostGameEvent = 'pause' | 'skipRound' | 'editScore' | 'endGame' | 'kickGame' | 'setTimer' | 'hostAddTime';

/** What the /host gateway hands to the gameplay layer (authenticated laptop host only). */
export interface HostBridge {
  hostCommand(event: HostGameEvent, body: Record<string, unknown>): Promise<Refusal>;
  /** Kick from tonight: true when the player was removed through the running game first. */
  kickTonight(playerId: string): Promise<boolean>;
  nightSettings(settings: { allowEdits?: boolean }): void;
  /** The night-wide "allow edits after submit" default (⚙️ Night tab). */
  readonly allowEditsDefault: boolean;
  /** End-of-night summary for the projector + each member's personal summary (built before closing). */
  nightEndSummary(nightId: string): Promise<{ projector: unknown; personal: Map<string, unknown> } | null>;
  nightEnded(): void;
  changed(): void;
  /** P2-5: laptop-only notice after a saved game could not be restored (null when none). */
  readonly recoveryNotice: { code: string; message: string } | null;
  dismissRecoveryNotice(): void;
}
