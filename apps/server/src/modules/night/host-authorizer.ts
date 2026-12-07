/**
 * Host (laptop) approval boundary — decisions.md §4 "Rejoining and device authorization" (2026-12-08).
 *
 * Several actions need **authenticated laptop host approval**: the first claim of a player profile in
 * a night, the return of a player kicked from tonight, and a take-over when the old phone is
 * unavailable. Host authentication does not exist yet, so the production authorizer DENIES
 * EVERYTHING — there is deliberately no temporary bypass. The future host/admin authentication
 * milestone replaces it with a real verifier (signed, single-use, night- and player-bound approvals).
 */

export type HostActionType = 'claimProfile' | 'rejoinKicked' | 'takeover';

export interface HostAction {
  type: HostActionType;
  nightId: string;
  playerId: string;
}

/** Opaque proof produced by the (future) authenticated host session. Never trusted as-is. */
export interface HostApproval {
  proof: string;
}

export interface HostAuthorizer {
  /** True only if `approval` is a valid host approval for exactly this action. */
  verify(approval: HostApproval | undefined, action: HostAction): Promise<boolean>;
}

export const HOST_AUTHORIZER = Symbol('HOST_AUTHORIZER');

/** Production default until host authentication is implemented: nothing is ever approved. */
export class DenyAllHostAuthorizer implements HostAuthorizer {
  async verify(): Promise<boolean> {
    return false;
  }
}
