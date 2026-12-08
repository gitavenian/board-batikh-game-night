import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { HOST_AUTHORIZER, type HostActionType, type HostApproval, type HostAuthorizer } from './host-authorizer';
import { NightError, NightService } from './night.service';
import { DEVICE_SESSION_MODEL, hashDeviceToken, type DeviceSessionDoc } from './schemas/device-session.schema';
import { NIGHT_MODEL, type NightDoc } from './schemas/night.schema';

/**
 * Device sessions (design.md Topics 3, 8, 9; decisions.md §4 lifecycle + device authorization, 2026-12-08).
 *
 *  - Tokens are random (≥ 32 chars, generated on the phone), sent only in the socket handshake;
 *    only their SHA-256 is stored.
 *  - A valid session token reconnects automatically (`hello` → active).
 *  - The FIRST claim of a profile in a night needs host approval; a player kicked from tonight also.
 *  - Voluntary leave (2-A): the original device keeps a RETURN-ONLY credential (`hello` → returnOnly;
 *    no gameplay). Returning with it needs nothing else; returning from ANOTHER device needs a transfer
 *    approved on the original device or by the host.
 *  - Take-over needs approval from the CURRENTLY AUTHORIZED PHONE (its valid token) or, if it is
 *    unavailable, the host. The old token stops working at once.
 *  - Requests/confirmations alone never create a session or expose anything.
 *  - Host approvals are verified (and consumed) by the injected HostAuthorizer, bound to the
 *    requesting device's token hash.
 */

export type TakeoverApproval = { currentDeviceToken: string } | { host: HostApproval };

export type ClaimResult =
  | { status: 'claimed'; sessionId: string; joinIndex: number; rejoined: boolean }
  | { status: 'resumed'; sessionId: string }
  | { status: 'takeoverRequired' }
  | { status: 'transferRequired' }
  | { status: 'approvalRequired'; reason: 'firstClaim' | 'kickedTonight' | 'returnWithoutCredential' };

export type HelloResult = { status: 'active' | 'returnOnly'; sessionId: string; nightId: string; playerId: string };

const oid = (id: string | Types.ObjectId) => (typeof id === 'string' ? new Types.ObjectId(id) : id);
type SessionLean = { _id: Types.ObjectId; tokenHash: string; returnOnly?: boolean; night: Types.ObjectId; player: Types.ObjectId };

@Injectable()
export class SessionService {
  constructor(
    @InjectModel(DEVICE_SESSION_MODEL) private readonly sessions: Model<DeviceSessionDoc>,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
    private readonly night: NightService,
    @Inject(HOST_AUTHORIZER) private readonly hostAuthorizer: HostAuthorizer,
  ) {}

  /** A new random device token (base64url, 256 bits). Phones generate their own the same way. */
  static newToken(): string {
    return randomBytes(32).toString('base64url');
  }

  /** SHA-256 of a well-formed token (throws `invalid` otherwise). */
  static hash(token: string): string {
    if (typeof token !== 'string' || token.length < 32 || token.length > 256) throw new NightError('invalid', 'Malformed device token');
    return hashDeviceToken(token);
  }

  private async memberState(night: Types.ObjectId, player: Types.ObjectId): Promise<'notMember' | 'active' | 'departed' | 'kicked'> {
    const n = await this.nights.findOne({ _id: night }, { players: 1, departed: 1, kicked: 1 }).lean<{ players: Types.ObjectId[]; departed?: Types.ObjectId[]; kicked?: Types.ObjectId[] }>();
    const id = String(player);
    if (!n || !n.players.map(String).includes(id)) return 'notMember';
    if ((n.kicked ?? []).map(String).includes(id)) return 'kicked';
    if ((n.departed ?? []).map(String).includes(id)) return 'departed';
    return 'active';
  }

  /** What a claim by this device would need right now (used by the realtime layer to open a request). */
  async claimRequirement(nightId: string | Types.ObjectId, playerId: string | Types.ObjectId, token: string): Promise<{ hostAction: HostActionType | null; kind: ClaimResult['status'] }> {
    const r = await this.claim(nightId, playerId, token, undefined, { dryRun: true });
    if (r.status === 'approvalRequired') return { hostAction: r.reason === 'firstClaim' ? 'claimProfile' : r.reason === 'kickedTonight' ? 'rejoinKicked' : 'returnTransfer', kind: r.status };
    return { hostAction: null, kind: r.status };
  }

  /**
   * Tap an avatar. Same device again → resumed (or, with a return-only credential, back in the night).
   * Player connected on another device → take-over needed; a voluntary leaver's credential on another
   * device → transfer needed (nothing changes in either case). A first claim tonight, a kicked return
   * or a return without the original credential needs a VERIFIED host approval for this device.
   */
  async claim(
    nightId: string | Types.ObjectId,
    playerId: string | Types.ObjectId,
    token: string,
    hostApproval?: HostApproval,
    options: { dryRun?: boolean } = {},
  ): Promise<ClaimResult> {
    this.night.assertReady();
    const tokenHash = SessionService.hash(token);
    const night = oid(nightId);
    const player = oid(playerId);
    const existing = await this.sessions.findOne({ night, player }).select('+tokenHash').lean<SessionLean>();
    if (existing) {
      if (existing.tokenHash !== tokenHash) return existing.returnOnly ? { status: 'transferRequired' } : { status: 'takeoverRequired' };
      if (!existing.returnOnly) return { status: 'resumed', sessionId: String(existing._id) };
      if (options.dryRun) return { status: 'claimed', sessionId: String(existing._id), joinIndex: -1, rejoined: true };
      // Voluntary return with the original device's credential.
      const { joinIndex } = await this.night.join(night, player, { hostApproved: false });
      await this.sessions.updateOne({ _id: existing._id, tokenHash, returnOnly: true }, { $set: { returnOnly: false, lastSeenAt: new Date() } });
      return { status: 'claimed', sessionId: String(existing._id), joinIndex, rejoined: true };
    }

    const state = await this.memberState(night, player);
    // An ACTIVE member without any session (e.g. a claim interrupted between joining and creating the
    // session, or a lost race) is treated like a first claim on this device: host approval needed —
    // never a free claim of someone's profile.
    const reason = state === 'notMember' || state === 'active' ? 'firstClaim' : state === 'kicked' ? 'kickedTonight' : state === 'departed' ? 'returnWithoutCredential' : null;
    let hostApproved = false;
    if (reason) {
      if (options.dryRun || !hostApproval) return { status: 'approvalRequired', reason };
      const type: HostActionType = reason === 'firstClaim' ? 'claimProfile' : reason === 'kickedTonight' ? 'rejoinKicked' : 'returnTransfer';
      hostApproved = await this.hostAuthorizer.verify(hostApproval, { type, nightId: String(night), playerId: String(player), deviceTokenHash: tokenHash });
      if (!hostApproved) return { status: 'approvalRequired', reason };
    }
    if (options.dryRun) return { status: 'claimed', sessionId: '', joinIndex: -1, rejoined: state !== 'notMember' };
    // A token already bound to another session is refused BEFORE anything is written (no side effects).
    if (await this.sessions.exists({ tokenHash })) throw new NightError('invalid', 'This device token is already in use');
    const { joinIndex, status } = await this.night.join(night, player, { hostApproved });
    try {
      const created = await this.sessions.create({ tokenHash, player, night });
      return { status: 'claimed', sessionId: String(created._id), joinIndex, rejoined: status === 'rejoined' };
    } catch (error) {
      const e = error as { code?: number; keyPattern?: Record<string, unknown> };
      if (e.code === 11000) {
        if (e.keyPattern?.tokenHash) throw new NightError('invalid', 'This device token is already in use');
        return { status: 'takeoverRequired' }; // another device claimed the player at the same moment
      }
      throw error;
    }
  }

  /**
   * Approved device change, in one atomic conditional write; the previous token stops working.
   *  - active player → take-over; voluntary leaver's return-only credential → transfer (stays
   *    return-only until the new device claims with it).
   *  - approval = the currently authorized device's own valid token, or a verified host approval
   *    bound to the NEW device ('takeover' / 'returnTransfer').
   */
  async takeOver(nightId: string | Types.ObjectId, playerId: string | Types.ObjectId, newToken: string, approval: TakeoverApproval): Promise<{ sessionId: string; transfer: boolean }> {
    this.night.assertReady();
    const newHash = SessionService.hash(newToken);
    const night = oid(nightId);
    const player = oid(playerId);
    const n = await this.nights.findOne({ _id: night }, { status: 1, ending: 1 }).lean<{ status: string; ending: unknown }>();
    if (!n || n.status !== 'open' || n.ending) throw new NightError('notOpen', 'The night is not open');
    const state = await this.memberState(night, player);
    if (state === 'kicked' || state === 'notMember') throw new NightError('notMember', 'The player is not an active member tonight');
    const current = await this.sessions.findOne({ night, player }).lean<{ _id: Types.ObjectId; returnOnly?: boolean }>();
    if (!current) throw new NightError('noSession', 'Nothing to take over — claim the player instead');
    const transfer = !!current.returnOnly;
    if (transfer !== (state === 'departed')) throw new NightError('conflict', 'Session and night state disagree');

    const filter: Record<string, unknown> = { _id: current._id, returnOnly: transfer };
    if (approval && 'currentDeviceToken' in approval) {
      let currentHash: string;
      try {
        currentHash = SessionService.hash(approval.currentDeviceToken);
      } catch {
        throw new NightError('notAuthorized', 'Not approved by the current device');
      }
      filter.tokenHash = currentHash; // atomic: only if that device is STILL the authorized one
    } else if (
      !(approval && 'host' in approval && (await this.hostAuthorizer.verify(approval.host, { type: transfer ? 'returnTransfer' : 'takeover', nightId: String(night), playerId: String(player), deviceTokenHash: newHash })))
    ) {
      throw new NightError('notAuthorized', 'Needs approval from the current device or the laptop host');
    }
    try {
      const before = await this.sessions.findOneAndUpdate(filter, { $set: { tokenHash: newHash, lastSeenAt: new Date() } }, { new: false }).lean<{ _id: Types.ObjectId }>();
      if (!before) throw new NightError('notAuthorized', 'Not approved by the current device');
      return { sessionId: String(before._id), transfer };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new NightError('invalid', 'This device token is already in use');
      throw error;
    }
  }

  /**
   * A phone connects with its token ("hello"). active = may play; returnOnly = may only come back
   * (voluntary leaver's original device). null = unknown/revoked/replaced token, night not open or
   * ending, or the player was kicked from tonight.
   */
  async hello(token: string): Promise<HelloResult | null> {
    this.night.assertReady();
    let tokenHash: string;
    try {
      tokenHash = SessionService.hash(token);
    } catch {
      return null;
    }
    const session = await this.sessions.findOneAndUpdate({ tokenHash }, { $set: { lastSeenAt: new Date() } }, { new: true }).lean<SessionLean>();
    if (!session) return null;
    const n = await this.nights.findOne({ _id: session.night, status: 'open', ending: null }, { departed: 1, kicked: 1 }).lean<{ departed?: Types.ObjectId[]; kicked?: Types.ObjectId[] }>();
    if (!n) return null;
    const id = String(session.player);
    if ((n.kicked ?? []).map(String).includes(id)) return null;
    const departed = (n.departed ?? []).map(String).includes(id);
    // Voluntary leave writes "departed" and then marks the session return-only; a voluntary return
    // clears "departed" and then re-activates the session. A device checked between the two writes
    // sees one of these in-between states: answer RETURN-ONLY (least privilege — never playable, and
    // the phone is not briefly treated as a stranger). Corrected 2026-12-08. An interrupted return
    // heals itself: the same device's next claim re-activates the session.
    if (departed !== !!session.returnOnly) return { status: 'returnOnly', sessionId: String(session._id), nightId: String(session.night), playerId: id };
    return { status: departed ? 'returnOnly' : 'active', sessionId: String(session._id), nightId: String(session.night), playerId: id };
  }

  /** Revoke a player's session (kick handles this via NightService.leave). */
  async revoke(nightId: string | Types.ObjectId, playerId: string | Types.ObjectId): Promise<boolean> {
    return (await this.sessions.deleteMany({ night: oid(nightId), player: oid(playerId) })).deletedCount > 0;
  }
}
