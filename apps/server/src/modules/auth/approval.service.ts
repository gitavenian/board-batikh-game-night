import { createHash, randomBytes } from 'node:crypto';
import type { HostAction, HostActionType, HostApproval, HostAuthorizer } from '../night/host-authorizer';

/**
 * Pending requests and single-use approvals (decided 2026-12-08). In memory only — a server restart
 * simply drops pending requests (phones ask again). Nothing here is ever sent to a client except the
 * request id to the requesting phone and the pending list to the authenticated host.
 *
 *  - A request is bound to: action, night, player and the requesting device's token hash.
 *  - Approving creates a short-lived, single-use proof (only its hash is kept) — approve twice → the
 *    second attempt fails; verify twice (replay) → the second fails; an expired proof fails.
 *  - Approvals are created only by the authenticated host (/host) or, for take-over / transfer,
 *    by the currently authorized phone — callers enforce who may approve.
 */

export type RequestAction = HostActionType;

export interface PendingRequest {
  id: string;
  action: RequestAction;
  nightId: string;
  playerId: string;
  deviceTokenHash: string;
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'approved' | 'rejected';
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export class ApprovalService implements HostAuthorizer {
  private readonly requests = new Map<string, PendingRequest>();
  /** proof hash → the request it approves (single use). */
  private readonly approvals = new Map<string, { requestId: string; expiresAt: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Creates (or returns the existing pending) request for this exact device + action + player + night. */
  createRequest(input: Omit<PendingRequest, 'id' | 'createdAt' | 'expiresAt' | 'status'>): PendingRequest {
    return this.open(input).request;
  }

  /**
   * One actionable request per player (SYS-03, 2026-12-13): the same device asking again gets its
   * existing pending request back (no duplicate). A newer request for the same player — from this
   * device with another action, or from a different device — SUPERSEDES the older pending ones (they
   * are removed and returned so the caller can tell those devices). The host therefore lists one entry
   * per player, and approving it can never also approve an older competing device.
   */
  open(input: Omit<PendingRequest, 'id' | 'createdAt' | 'expiresAt' | 'status'>): { request: PendingRequest; superseded: PendingRequest[] } {
    this.prune();
    for (const r of this.requests.values()) {
      if (r.status === 'pending' && r.action === input.action && r.nightId === input.nightId && r.playerId === input.playerId && r.deviceTokenHash === input.deviceTokenHash) return { request: { ...r }, superseded: [] };
    }
    const superseded = this.removeWhere((r) => r.nightId === input.nightId && r.playerId === input.playerId);
    const t = this.now();
    const request: PendingRequest = { ...input, id: randomBytes(16).toString('base64url'), createdAt: t, expiresAt: t + this.ttlMs, status: 'pending' };
    this.requests.set(request.id, request);
    return { request: { ...request }, superseded };
  }

  /** Removes PENDING requests matching `match` (obsolete ones); returns copies of what was removed. */
  removeWhere(match: (r: PendingRequest) => boolean): PendingRequest[] {
    this.prune();
    const removed: PendingRequest[] = [];
    for (const [id, r] of this.requests) {
      if (r.status === 'pending' && match(r)) {
        this.requests.delete(id);
        removed.push({ ...r });
      }
    }
    return removed;
  }

  get(requestId: string): PendingRequest | null {
    this.prune();
    const r = this.requests.get(requestId);
    return r ? { ...r } : null;
  }

  /** Pending requests of a night (for the authenticated host's Approve / Reject list). */
  pending(nightId: string): PendingRequest[] {
    this.prune();
    return [...this.requests.values()].filter((r) => r.nightId === nightId && r.status === 'pending').map((r) => ({ ...r }));
  }

  /**
   * Approves a pending request ONCE and returns a single-use proof (synchronous check-and-set, so
   * two simultaneous approvals can't both succeed). `expect` guards against approving something else.
   */
  approve(requestId: string, expect?: { action?: RequestAction; playerId?: string; nightId?: string }): HostApproval | null {
    this.prune();
    const r = this.requests.get(requestId);
    if (!r || r.status !== 'pending' || r.expiresAt <= this.now()) return null;
    if (expect?.action && r.action !== expect.action) return null;
    if (expect?.playerId && r.playerId !== expect.playerId) return null;
    if (expect?.nightId && r.nightId !== expect.nightId) return null;
    r.status = 'approved';
    const proof = randomBytes(32).toString('base64url');
    this.approvals.set(sha(proof), { requestId, expiresAt: r.expiresAt });
    return { proof };
  }

  /** Rejects a pending request once (a repeat, or a request already decided / expired / gone, returns false). */
  reject(requestId: string): boolean {
    this.prune();
    const r = this.requests.get(requestId);
    if (!r || r.status !== 'pending') return false;
    r.status = 'rejected';
    return true;
  }

  /** HostAuthorizer: consumes the proof (single use) and checks it matches this exact action. */
  async verify(approval: HostApproval | undefined, action: HostAction): Promise<boolean> {
    if (!approval || typeof approval.proof !== 'string' || approval.proof.length < 32) return false;
    const key = sha(approval.proof);
    const entry = this.approvals.get(key);
    if (!entry) return false;
    this.approvals.delete(key); // single use — even when the checks below fail
    const r = this.requests.get(entry.requestId);
    if (!r || r.status !== 'approved' || entry.expiresAt <= this.now()) return false;
    const ok = r.action === action.type && r.nightId === action.nightId && r.playerId === action.playerId && r.deviceTokenHash === action.deviceTokenHash;
    if (ok) this.requests.delete(r.id);
    return ok;
  }

  private prune(): void {
    const t = this.now();
    for (const [id, r] of this.requests) if (r.expiresAt <= t) this.requests.delete(id);
    for (const [k, a] of this.approvals) if (a.expiresAt <= t) this.approvals.delete(k);
  }
}
