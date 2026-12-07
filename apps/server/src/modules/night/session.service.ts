import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { HOST_AUTHORIZER, type HostApproval, type HostAuthorizer } from './host-authorizer';
import { NightError, NightService } from './night.service';
import { DEVICE_SESSION_MODEL, hashDeviceToken, type DeviceSessionDoc } from './schemas/device-session.schema';
import { NIGHT_MODEL, type NightDoc } from './schemas/night.schema';

/**
 * Device sessions (design.md Topics 3, 8, 9; decisions.md §4 lifecycle + device authorization, 2026-12-08).
 * Internal service only: NOT exposed over the network until authentication + socket security exist.
 *
 *  - Tokens are random (32 bytes), given only to the phone; only their SHA-256 is stored.
 *  - A valid existing session token reconnects automatically (`hello`).
 *  - The FIRST claim of a player profile in a night needs authenticated laptop HOST approval;
 *    a player kicked from tonight also needs host approval to return; a voluntary leaver may return.
 *  - Take-over needs approval from the CURRENTLY AUTHORIZED PHONE (proof: its valid token) or, if
 *    that phone is unavailable, HOST approval. The old token stops working at once.
 *  - A claim/take-over request or a confirmation alone never creates a session or exposes anything.
 *  - Host approvals are verified by the injected HostAuthorizer (denies everything until host auth exists).
 */

export type TakeoverApproval = { currentDeviceToken: string } | { host: HostApproval };

export type ClaimResult =
  | { status: 'claimed'; sessionId: string; joinIndex: number; rejoined: boolean }
  | { status: 'resumed'; sessionId: string }
  | { status: 'takeoverRequired' }
  | { status: 'approvalRequired'; reason: 'firstClaim' | 'kickedTonight' };

const oid = (id: string | Types.ObjectId) => (typeof id === 'string' ? new Types.ObjectId(id) : id);

@Injectable()
export class SessionService {
  constructor(
    @InjectModel(DEVICE_SESSION_MODEL) private readonly sessions: Model<DeviceSessionDoc>,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
    private readonly night: NightService,
    @Inject(HOST_AUTHORIZER) private readonly hostAuthorizer: HostAuthorizer,
  ) {}

  /** A new random device token (base64url, 256 bits). Never stored in clear. */
  static newToken(): string {
    return randomBytes(32).toString('base64url');
  }

  private static hash(token: string): string {
    if (typeof token !== 'string' || token.length < 32) throw new NightError('invalid', 'Malformed device token');
    return hashDeviceToken(token);
  }

  /**
   * Tap an avatar. Same device again → resumed. Player connected on another device → take-over
   * needed (nothing changes). Otherwise: a first claim tonight or a kicked-from-tonight return needs
   * a VERIFIED host approval (else `approvalRequired`, nothing created); a voluntary leaver returns
   * in the original join order (taking part from the next game).
   */
  async claim(nightId: string | Types.ObjectId, playerId: string | Types.ObjectId, token: string, hostApproval?: HostApproval): Promise<ClaimResult> {
    this.night.assertReady();
    const tokenHash = SessionService.hash(token);
    const night = oid(nightId);
    const player = oid(playerId);
    const existing = await this.sessions.findOne({ night, player }).select('+tokenHash').lean<{ _id: Types.ObjectId; tokenHash: string }>();
    if (existing) {
      return existing.tokenHash === tokenHash ? { status: 'resumed', sessionId: String(existing._id) } : { status: 'takeoverRequired' };
    }
    const requirement = await this.night.joinRequirement(night, player);
    let hostApproved = false;
    if (requirement !== 'none') {
      hostApproved = await this.hostAuthorizer.verify(hostApproval, { type: requirement === 'firstClaim' ? 'claimProfile' : 'rejoinKicked', nightId: String(night), playerId: String(player) });
      if (!hostApproved) return { status: 'approvalRequired', reason: requirement };
    }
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
   * Approved take-over: the player's single session moves to the new device's token in one atomic,
   * conditional write; the previous token stops working. Approval = the currently authorized phone's
   * own valid token, or (old phone unavailable) a verified host approval. Returns the session id so
   * the realtime layer can notify the replaced device.
   */
  async takeOver(nightId: string | Types.ObjectId, playerId: string | Types.ObjectId, newToken: string, approval: TakeoverApproval): Promise<{ sessionId: string }> {
    this.night.assertReady();
    const newHash = SessionService.hash(newToken);
    const night = oid(nightId);
    const player = oid(playerId);
    const n = await this.nights.findOne({ _id: night }, { status: 1, ending: 1, departed: 1 }).lean<{ status: string; ending: unknown; departed?: Types.ObjectId[] }>();
    if (!n || n.status !== 'open' || n.ending) throw new NightError('notOpen', 'The night is not open');
    if ((n.departed ?? []).map(String).includes(String(player))) throw new NightError('notMember', 'The player is no longer active tonight');
    if (!(await this.sessions.exists({ night, player }))) throw new NightError('noSession', 'Nothing to take over — claim the player instead');

    const filter: Record<string, unknown> = { night, player };
    if (approval && 'currentDeviceToken' in approval) {
      let currentHash: string;
      try {
        currentHash = SessionService.hash(approval.currentDeviceToken);
      } catch {
        throw new NightError('notAuthorized', 'Take-over was not approved by the current phone');
      }
      filter.tokenHash = currentHash; // atomic: only if that phone is STILL the authorized one
    } else if (!(approval && 'host' in approval && (await this.hostAuthorizer.verify(approval.host, { type: 'takeover', nightId: String(night), playerId: String(player) })))) {
      throw new NightError('notAuthorized', 'Take-over needs the current phone or the laptop host to approve it');
    }
    try {
      const before = await this.sessions.findOneAndUpdate(filter, { $set: { tokenHash: newHash, lastSeenAt: new Date() } }, { new: false }).lean<{ _id: Types.ObjectId }>();
      if (!before) throw new NightError('notAuthorized', 'Take-over was not approved by the current phone');
      return { sessionId: String(before._id) };
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new NightError('invalid', 'This device token is already in use');
      throw error;
    }
  }

  /**
   * A phone reconnects with its token ("hello"). Returns who it is tonight, or null when the token
   * is unknown, revoked, replaced, the night is not open / ending, or the player is no longer active.
   */
  async hello(token: string): Promise<{ sessionId: string; nightId: string; playerId: string } | null> {
    this.night.assertReady();
    let tokenHash: string;
    try {
      tokenHash = SessionService.hash(token);
    } catch {
      return null;
    }
    const session = await this.sessions.findOneAndUpdate({ tokenHash }, { $set: { lastSeenAt: new Date() } }, { new: true }).lean<{ _id: Types.ObjectId; night: Types.ObjectId; player: Types.ObjectId }>();
    if (!session) return null;
    const n = await this.nights.findOne({ _id: session.night, status: 'open', ending: null }, { departed: 1 }).lean<{ departed?: Types.ObjectId[] }>();
    if (!n || (n.departed ?? []).map(String).includes(String(session.player))) return null;
    return { sessionId: String(session._id), nightId: String(session.night), playerId: String(session.player) };
  }

  /** Revoke a player's session (leave / removal handle this via NightService.leave). */
  async revoke(nightId: string | Types.ObjectId, playerId: string | Types.ObjectId): Promise<boolean> {
    return (await this.sessions.deleteMany({ night: oid(nightId), player: oid(playerId) })).deletedCount > 0;
  }
}
