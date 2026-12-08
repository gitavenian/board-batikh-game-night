/**
 * Host (laptop) approval boundary — decisions.md §4 "Rejoining and device authorization" (2026-12-08).
 *
 * Actions that need **authenticated laptop host approval**: the first claim of a player profile in a
 * night, the return of a player kicked from tonight, a return from another device after a voluntary
 * leave (when the original device can't approve the transfer), and a take-over when the old phone is
 * unavailable. Approvals are verified by a HostAuthorizer — in the app that is the ApprovalService
 * (single-use, short-lived, server-side approvals bound to request/action/night/player/device).
 */

export type HostActionType = 'claimProfile' | 'rejoinKicked' | 'returnTransfer' | 'takeover';

export interface HostAction {
  type: HostActionType;
  nightId: string;
  playerId: string;
  /** SHA-256 of the REQUESTING device's token — an approval only works for that device. */
  deviceTokenHash: string;
}

/** Opaque proof created server-side by the ApprovalService. Never trusted as-is. */
export interface HostApproval {
  proof: string;
}

export interface HostAuthorizer {
  /** True only if `approval` is a valid, unused host approval for exactly this action (consumes it). */
  verify(approval: HostApproval | undefined, action: HostAction): Promise<boolean>;
}

export const HOST_AUTHORIZER = Symbol('HOST_AUTHORIZER');

/** Approves nothing (used where no host approvals may exist, e.g. some tests). */
export class DenyAllHostAuthorizer implements HostAuthorizer {
  async verify(): Promise<boolean> {
    return false;
  }
}
