import { Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Types, type Model } from 'mongoose';
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { GAME_EVENTS, HOST_EVENTS, IDENTITY_EVENTS, LOBBY_EVENTS, SERVER_EVENTS, type RejectionCode } from '@board-batikh/shared';
import type { Namespace, Socket } from 'socket.io';
import type { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';
import { ApprovalService, type PendingRequest } from '../auth/approval.service';
import { RateLimiter } from '../auth/rate-limiter';
import type { HostApproval } from '../night/host-authorizer';
import { NightError, NightService } from '../night/night.service';
import { NIGHT_MODEL, type NightDoc } from '../night/schemas/night.schema';
import { SessionService } from '../night/session.service';
import { PhotoUrlSigner } from '../photos/photo-urls';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
import type { PlayBridge } from './bridge';
import { DEVICE_TOKEN, PLAY_SCHEMAS } from './command-schemas';

/**
 * Phones (/play) — decided 2026-12-08.
 *  - Handshake: allowed Origin (adapter) + a device token in `auth.token` (never in the URL).
 *  - Every command: per-socket rate limit, strict payload schema, and a FRESH session check
 *    (`hello`), so revoked / replaced / kicked / ended sessions lose access immediately.
 *  - Rooms: `device:<tokenHash>` (this device), `player:<id>` (ACTIVE session only — the only room
 *    that ever receives that player's private view), `return:<id>` (return-only credential).
 *  - Host commands are never accepted here (the admin player's phone is still just a player).
 */

type PlaySocket = Socket & { data: { token: string; tokenHash: string; identity?: string; presence?: string; returnOnly?: string } };

/**
 * "I'm new — create me" requests: kept IN MEMORY until the laptop decides; the Player is created
 * only on approval (strangers can never write player records by themselves).
 */
export interface PendingNewPlayer {
  id: string;
  nightId: string;
  deviceTokenHash: string;
  names: { en: string; ar: string | null; hy: string | null };
  pronoun: 'he' | 'she';
  expiresAt: number;
}
const NEW_PLAYER_TTL_MS = 10 * 60 * 1000;

/**
 * Generic GUEST palette for brand-new players ("a random free colour", Host-Approve board; owner
 * 2026-12-08): soft colours chosen to be clearly different from every existing player colour and from
 * the brand palette — never derived from player profiles. A colour in use by an active player or
 * tonight's members is skipped while others are free.
 */
export const NEW_PLAYER_COLORS = ['#7FD3EA', '#B8A4E3', '#A6D96A', '#F6A96B', '#6FCDBE', '#E9A6C9', '#D8C26A', '#94B4F2'];
const GAMEPLAY = new Set<string>([...Object.values(GAME_EVENTS), ...Object.values(LOBBY_EVENTS)]);
const HOST_ONLY = new Set<string>(Object.values(HOST_EVENTS));
const HANDLED = new Set<string>([IDENTITY_EVENTS.rename, IDENTITY_EVENTS.claimPlayer, IDENTITY_EVENTS.confirmTakeover, IDENTITY_EVENTS.approveTakeover, IDENTITY_EVENTS.rejectTakeover, IDENTITY_EVENTS.leaveNight, IDENTITY_EVENTS.searchHidden, IDENTITY_EVENTS.newPlayer, IDENTITY_EVENTS.cancelClaim, 'ping']);

@WebSocketGateway({ namespace: '/play', path: '/socket.io' })
export class PlayGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() private nsp!: Namespace;
  private readonly logger = new Logger('PlayGateway');
  private readonly rate: RateLimiter;
  /** Host approvals waiting for an offline requesting device: key = device|player|action. */
  private readonly waiting = new Map<string, { proof: HostApproval; expiresAt: number }>();

  constructor(
    private readonly night: NightService,
    private readonly sessions: SessionService,
    private readonly approvals: ApprovalService,
    config: AppConfigService,
    private readonly photos: PhotoUrlSigner,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
  ) {
    this.rate = new RateLimiter(config.get('SOCKET_RATE_LIMIT'), 10_000);
  }

  afterInit(nsp: Namespace): void {
    nsp.use((socket, next) => {
      const parsed = DEVICE_TOKEN.safeParse((socket.handshake.auth as { token?: unknown } | undefined)?.token);
      if (!parsed.success) return next(new Error('unauthorized'));
      (socket as PlaySocket).data.token = parsed.data;
      (socket as PlaySocket).data.tokenHash = SessionService.hash(parsed.data);
      next();
    });
  }

  async handleConnection(socket: PlaySocket): Promise<void> {
    void socket.join(`device:${socket.data.tokenHash}`);
    socket.onAny((event: string, body: unknown) => {
      if (HANDLED.has(event)) return;
      if (!this.rate.hit(socket.id)) return this.reject(socket, event, 'rateLimited');
      if (HOST_ONLY.has(event)) return this.reject(socket, event, 'notAllowed'); // no role escalation
      if (GAMEPLAY.has(event)) void this.gameplay(socket, event, body);
    });
    await this.refresh(socket);
    this.bridge?.changed(); // a not-yet-joined phone needs the join list right away
  }

  handleDisconnect(socket: PlaySocket): void {
    this.rate.reset(socket.id);
    if (socket.data.presence) this.bridge?.presence(socket.data.presence, false);
    socket.data.presence = undefined;
  }

  /** Set by the gameplay bridge (realtime module). Without it, gameplay answers `noActiveGame`. */
  bridge?: PlayBridge;

  // ───────────────────────────── helpers

  private reject(socket: Socket, event: string, code: RejectionCode, message?: string): void {
    socket.emit(SERVER_EVENTS.rejected, { code, event, ...(message ? { message } : {}) });
  }

  private parse<S extends z.ZodTypeAny>(socket: Socket, event: string, schema: S, body: unknown): z.infer<S> | null {
    if (!this.rate.hit(socket.id)) {
      this.reject(socket, event, 'rateLimited');
      return null;
    }
    const parsed = schema.safeParse(body ?? {});
    if (!parsed.success) {
      this.reject(socket, event, 'invalidPayload');
      return null;
    }
    return parsed.data;
  }

  /** Re-checks this device's session and puts the socket in exactly the right rooms. */
  private async refresh(socket: PlaySocket): Promise<Awaited<ReturnType<SessionService['hello']>>> {
    const who = this.night.isReady ? await this.sessions.hello(socket.data.token) : null;
    for (const room of socket.rooms) if (room.startsWith('player:') || room.startsWith('return:')) void socket.leave(room);
    if (who?.status === 'active') void socket.join(`player:${who.playerId}`);
    if (who?.status === 'returnOnly') void socket.join(`return:${who.playerId}`);
    // Not playing yet (anonymous or return-only): this device receives the public join list.
    if (who?.status === 'active') void socket.leave('join');
    else void socket.join('join');
    socket.data.returnOnly = who?.status === 'returnOnly' ? who.playerId : undefined;
    // Presence counts sockets of ACTIVE sessions only (return-only / anonymous / revoked never count).
    const active = who?.status === 'active' ? who.playerId : undefined;
    if (socket.data.presence !== active) {
      const before = socket.data.presence;
      socket.data.presence = active;
      if (before) this.bridge?.presence(before, false);
      if (active) this.bridge?.presence(active, true);
    }
    const identity = who ? { status: who.status, playerId: who.playerId } : { status: 'anonymous' };
    const key = JSON.stringify(identity);
    if (socket.data.identity !== key) {
      socket.data.identity = key; // only when it changes
      socket.emit(SERVER_EVENTS.identity, identity);
      if (who) this.settleRequests(socket, who);
    }
    return who;
  }

  /**
   * A device is (back) in as a player (new connection or a state change): requests that became
   * obsolete are removed (SYS-03, 2026-12-13) and requests waiting for THIS device's decision are shown
   * to it again (an approving phone that was offline / reloaded still gets the prompt — SYS-02).
   *  - every pending request of this device for this player (it is in; asking is moot);
   *  - ACTIVE: other devices' first-claim / kicked-return / transfer requests for this player (the
   *    player now has an active session here — those approvals could no longer be used); their devices
   *    are told the request is over. Take-over requests stay: this phone decides them.
   * Nothing is created or approved here.
   */
  private settleRequests(socket: PlaySocket, who: NonNullable<Awaited<ReturnType<SessionService['hello']>>>): void {
    const mine = this.approvals.removeWhere((r) => r.nightId === who.nightId && r.deviceTokenHash === socket.data.tokenHash && (who.status === 'active' || r.playerId === who.playerId));
    const obsolete = who.status === 'active' ? this.approvals.removeWhere((r) => r.nightId === who.nightId && r.playerId === who.playerId && r.action !== 'takeover') : [];
    for (const r of obsolete) this.nsp.to(`device:${r.deviceTokenHash}`).emit(SERVER_EVENTS.claimRejected, { requestId: r.id, reason: 'superseded' });
    const decide = who.status === 'active' ? 'takeover' : 'returnTransfer';
    for (const r of this.approvals.pending(who.nightId)) {
      if (r.playerId === who.playerId && r.action === decide && r.deviceTokenHash !== socket.data.tokenHash) socket.emit(SERVER_EVENTS.takeoverRequest, { requestId: r.id, expiresInMs: Math.max(0, r.expiresAt - Date.now()) });
    }
    if (mine.length || obsolete.length) this.onPendingChanged?.(who.nightId);
  }

  /**
   * Opens (or re-uses) the single pending request for a player (ApprovalService.open) and tells the
   * devices whose older requests it superseded — the waiting phone and, for a take-over, the prompt on
   * the currently authorized phone.
   */
  private openRequest(input: Omit<PendingRequest, 'id' | 'createdAt' | 'expiresAt' | 'status'>): PendingRequest {
    const { request, superseded } = this.approvals.open(input);
    for (const r of superseded) this.closed(r, 'superseded');
    return request;
  }

  /** A request is over without being completed: its device and any phone showing its prompt are told. */
  private closed(r: PendingRequest, reason: 'superseded' | 'rejected' | 'cancelled' | 'requesterGone'): void {
    if (reason !== 'cancelled') this.nsp.to(`device:${r.deviceTokenHash}`).emit(SERVER_EVENTS.claimRejected, reason === 'rejected' ? { requestId: r.id } : { requestId: r.id, reason });
    if (r.action === 'takeover' || r.action === 'returnTransfer') this.nsp.to(r.action === 'takeover' ? `player:${r.playerId}` : `return:${r.playerId}`).emit(SERVER_EVENTS.takeoverRequestClosed, { requestId: r.id });
  }

  /** Is the device with this token hash connected right now (any socket)? */
  async isDeviceConnected(deviceTokenHash: string): Promise<boolean> {
    return !!(await this.requesterSocket(deviceTokenHash));
  }

  private async openNightId(): Promise<string | null> {
    const n = await this.night.unfinishedNight();
    return n && !n.ending ? String(n._id) : null;
  }

  private key(deviceTokenHash: string, playerId: string, action: string): string {
    return `${deviceTokenHash}|${playerId}|${action}`;
  }

  /** Every gameplay / lobby command: fresh session check, then the gameplay layer decides (server-authoritative). */
  private async gameplay(socket: PlaySocket, event: string, body: unknown): Promise<void> {
    const who = await this.refresh(socket);
    if (who?.status !== 'active') return this.reject(socket, event, 'notAllowed'); // anonymous / return-only / revoked
    if (!this.bridge) return this.reject(socket, event, 'noActiveGame');
    try {
      const refusal = await this.bridge.gameplay(who.playerId, event, body);
      if (refusal) this.reject(socket, event, refusal.code, refusal.message);
    } catch (error) {
      this.fail(socket, event, error);
    }
  }

  /** Refusal to one device (used by the bridge for its own checks). */
  sendRejected(socket: Socket, event: string, code: RejectionCode, message?: string): void {
    this.reject(socket, event, code, message);
  }

  private fail(socket: Socket, event: string, error: unknown): void {
    if (error instanceof NightError) return this.reject(socket, event, 'notAllowed', error.code);
    this.logger.warn(`${event} failed (${(error as Error).name})`); // no messages: they may contain identifiers
    this.reject(socket, event, 'notAllowed');
  }

  // ───────────────────────────── identity commands

  @SubscribeMessage(IDENTITY_EVENTS.claimPlayer)
  async claimPlayer(@ConnectedSocket() socket: PlaySocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'claimPlayer', PLAY_SCHEMAS.claimPlayer, body);
    if (!cmd) return;
    try {
      const nightId = await this.openNightId();
      if (!nightId) return this.reject(socket, 'claimPlayer', 'notAllowed', 'noOpenNight');
      const need = await this.sessions.claimRequirement(nightId, cmd.playerId, socket.data.token);
      let proof: HostApproval | undefined;
      if (need.hostAction) {
        const waiting = this.waiting.get(this.key(socket.data.tokenHash, cmd.playerId, need.hostAction));
        if (waiting && waiting.expiresAt > Date.now()) proof = waiting.proof;
      }
      const result = await this.sessions.claim(nightId, cmd.playerId, socket.data.token, proof);
      if (need.hostAction) this.waiting.delete(this.key(socket.data.tokenHash, cmd.playerId, need.hostAction));
      if (result.status === 'claimed' || result.status === 'resumed') {
        await this.refresh(socket);
        this.bridge?.changed();
        return;
      }
      if (result.status === 'approvalRequired') {
        const request = this.openRequest({ action: need.hostAction!, nightId, playerId: cmd.playerId, deviceTokenHash: socket.data.tokenHash });
        socket.emit(SERVER_EVENTS.claimPending, { requestId: request.id, reason: result.reason, expiresInMs: Math.max(0, request.expiresAt - Date.now()) });
        this.onPendingChanged?.(nightId);
        return;
      }
      socket.emit(result.status === 'takeoverRequired' ? SERVER_EVENTS.takeoverRequired : SERVER_EVENTS.transferRequired, { playerId: cmd.playerId });
    } catch (error) {
      this.fail(socket, 'claimPlayer', error);
    }
  }

  /** "Yes, take over" — asks the currently authorized device (and lists it for the host). */
  @SubscribeMessage(IDENTITY_EVENTS.confirmTakeover)
  async confirmTakeover(@ConnectedSocket() socket: PlaySocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'confirmTakeover', PLAY_SCHEMAS.confirmTakeover, body);
    if (!cmd) return;
    try {
      const nightId = await this.openNightId();
      if (!nightId) return this.reject(socket, 'confirmTakeover', 'notAllowed', 'noOpenNight');
      const need = await this.sessions.claimRequirement(nightId, cmd.playerId, socket.data.token);
      if (need.kind !== 'takeoverRequired' && need.kind !== 'transferRequired') return this.reject(socket, 'confirmTakeover', 'notAllowed');
      const action = need.kind === 'takeoverRequired' ? 'takeover' : 'returnTransfer';
      const request = this.openRequest({ action, nightId, playerId: cmd.playerId, deviceTokenHash: socket.data.tokenHash });
      const expiresInMs = Math.max(0, request.expiresAt - Date.now());
      this.nsp.to(action === 'takeover' ? `player:${cmd.playerId}` : `return:${cmd.playerId}`).emit(SERVER_EVENTS.takeoverRequest, { requestId: request.id, expiresInMs });
      socket.emit(SERVER_EVENTS.claimPending, { requestId: request.id, reason: action, expiresInMs });
      this.onPendingChanged?.(nightId);
    } catch (error) {
      this.fail(socket, 'confirmTakeover', error);
    }
  }

  /** The CURRENTLY AUTHORIZED device approves a take-over / transfer of its own player. */
  @SubscribeMessage(IDENTITY_EVENTS.approveTakeover)
  async approveTakeover(@ConnectedSocket() socket: PlaySocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'approveTakeover', PLAY_SCHEMAS.approveTakeover, body);
    if (!cmd) return;
    try {
      const who = await this.refresh(socket);
      const request = this.approvals.get(cmd.requestId);
      if (!who || !request || request.status !== 'pending' || request.playerId !== who.playerId || request.nightId !== who.nightId) return this.reject(socket, 'approveTakeover', 'notAllowed');
      const expected = who.status === 'active' ? 'takeover' : 'returnTransfer';
      if (request.action !== expected) return this.reject(socket, 'approveTakeover', 'notAllowed');
      const requester = await this.requesterSocket(request.deviceTokenHash);
      if (!requester) {
        // the asking phone is gone: the request is obsolete (it would show up again when that phone asks again)
        for (const r of this.approvals.removeWhere((x) => x.id === request.id)) this.closed(r, 'requesterGone');
        this.onPendingChanged?.(request.nightId);
        return this.reject(socket, 'approveTakeover', 'notAllowed', 'requesterGone');
      }
      if (!this.approvals.approve(request.id, { action: expected, playerId: who.playerId })) return this.reject(socket, 'approveTakeover', 'notAllowed'); // single use
      await this.completeDeviceChange(request, requester, { currentDeviceToken: socket.data.token });
      this.onPendingChanged?.(request.nightId); // the laptop drops the same request from its list
    } catch (error) {
      this.fail(socket, 'approveTakeover', error);
    }
  }

  @SubscribeMessage(IDENTITY_EVENTS.rejectTakeover)
  async rejectTakeover(@ConnectedSocket() socket: PlaySocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'rejectTakeover', PLAY_SCHEMAS.rejectTakeover, body);
    if (!cmd) return;
    const who = await this.refresh(socket);
    const request = this.approvals.get(cmd.requestId);
    if (!who || !request || request.playerId !== who.playerId || !['takeover', 'returnTransfer'].includes(request.action)) {
      // already decided / expired / superseded (e.g. a double tap): idempotent — just close the prompt here
      if (!request) socket.emit(SERVER_EVENTS.takeoverRequestClosed, { requestId: cmd.requestId });
      return request ? this.reject(socket, 'rejectTakeover', 'notAllowed') : undefined;
    }
    if (this.approvals.reject(request.id)) {
      this.closed(request, 'rejected');
      this.onPendingChanged?.(request.nightId);
    }
  }

  /** "Leave tonight" (voluntary): keeps a return-only credential on this device (2-A). */
  @SubscribeMessage(IDENTITY_EVENTS.leaveNight)
  async leaveNight(@ConnectedSocket() socket: PlaySocket, @MessageBody() body: unknown): Promise<void> {
    if (!this.parse(socket, 'leaveNight', PLAY_SCHEMAS.leaveNight, body)) return;
    try {
      const who = await this.refresh(socket);
      if (who?.status !== 'active') return this.reject(socket, 'leaveNight', 'notAllowed');
      // In a running game: leave cleanly through the engine (no pause; key role passes on; the
      // engine's effect then records the leave on the night). Otherwise: leave the night directly.
      const viaGame = (await this.bridge?.leaveNight(who.playerId)) ?? false;
      if (!viaGame) await this.night.leave(who.nightId, who.playerId);
      await this.refreshDevicesOf(who.playerId);
      this.bridge?.changed();
    } catch (error) {
      this.fail(socket, 'leaveNight', error);
    }
  }

  /**
   * ⚙️ Rename (ux-ui.md Phone menu): the player changes their OWN three names — lobby / menu only,
   * never while they are in the running game. Same rules as the Player record (English required,
   * trimmed, ≤ 60; blank Arabic / Armenian → none). The permanent identity (id, key), history and
   * private restrictions are untouched: they all point to the player's id, not the name.
   */
  @SubscribeMessage(IDENTITY_EVENTS.rename)
  async rename(@ConnectedSocket() socket: PlaySocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'rename', PLAY_SCHEMAS.rename, body);
    if (!cmd) return;
    try {
      const who = await this.refresh(socket);
      if (who?.status !== 'active') return this.reject(socket, 'rename', 'notAllowed');
      if (this.bridge?.isInGame(who.playerId)) return this.reject(socket, 'rename', 'wrongPhase', 'renameOnlyInLobby');
      const player = await this.players.findById(who.playerId);
      if (!player) return this.reject(socket, 'rename', 'notAllowed');
      player.set('names', { en: cmd.en, ar: cmd.ar ?? null, hy: cmd.hy ?? null });
      await player.save();
      this.bridge?.changed();
      this.onPendingChanged?.(who.nightId);
    } catch (error) {
      this.fail(socket, 'rename', error);
    }
  }

  /** Connection check (laptop only, via the host gateway): round-trip time of every joined phone. */
  async measurePing(rounds = 3, timeoutMs = 2000): Promise<{ playerId: string; delayMs: number | null }[]> {
    const byPlayer = new Map<string, PlaySocket[]>();
    for (const s of this.nsp?.sockets.values() ?? []) {
      const id = (s as PlaySocket).data.presence;
      if (id) byPlayer.set(id, [...(byPlayer.get(id) ?? []), s as PlaySocket]);
    }
    const once = async (s: PlaySocket): Promise<number | null> => {
      const t0 = performance.now();
      try {
        await s.timeout(timeoutMs).emitWithAck(SERVER_EVENTS.probe, {});
        return performance.now() - t0;
      } catch {
        return null;
      }
    };
    return Promise.all(
      [...byPlayer].map(async ([playerId, sockets]) => {
        const times: number[] = [];
        for (let i = 0; i < rounds; i++) {
          const results = (await Promise.all(sockets.map(once))).filter((t): t is number => t !== null);
          if (results.length) times.push(Math.min(...results));
        }
        return { playerId, delayMs: times.length ? Math.round(times.reduce((a, t) => a + t, 0) / times.length) : null };
      }),
    );
  }

  // ───────────────────────────── not on the list: hidden players + brand-new players

  private readonly newPlayers = new Map<string, PendingNewPlayer>();

  private pruneNewPlayers(): void {
    const now = Date.now();
    for (const [id, r] of this.newPlayers) if (r.expiresAt <= now) this.newPlayers.delete(id);
  }

  /** "I'm not on the list": hidden players whose English name contains the typed text (max 5). */
  @SubscribeMessage(IDENTITY_EVENTS.searchHidden)
  async searchHidden(@ConnectedSocket() socket: PlaySocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'searchHidden', PLAY_SCHEMAS.searchHidden, body);
    if (!cmd) return;
    try {
      const who = await this.refresh(socket);
      if (who?.status === 'active' || !(await this.openNightId())) return this.reject(socket, 'searchHidden', 'notAllowed');
      // Literal, case-insensitive "contains" match: every non-alphanumeric character is escaped.
      const escaped = [...cmd.name.trim()].map((ch) => (/[\p{L}\p{N} ]/u.test(ch) ? ch : `\\${ch}`)).join('');
      const pattern = new RegExp(escaped, 'i');
      const found = await this.players.find({ active: false, 'names.en': pattern }, { names: 1, color: 1, photo: 1 }).sort({ 'names.en': 1 }).limit(5).lean();
      const results = [];
      for (const p of found) {
        const nightsPlayed = await this.nights.countDocuments({ status: 'ended', isTest: false, players: p._id });
        results.push({ id: String(p._id), name: p.names.en, color: p.color, photoUrl: p.photo ? this.photos.url(String(p.photo)) : null, nightsPlayed });
      }
      socket.emit(SERVER_EVENTS.hiddenResults, { query: cmd.name, results });
    } catch (error) {
      this.fail(socket, 'searchHidden', error);
    }
  }

  /** "I'm new — create me": waits for the laptop; the Player is created only when approved. */
  @SubscribeMessage(IDENTITY_EVENTS.newPlayer)
  async newPlayer(@ConnectedSocket() socket: PlaySocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'newPlayer', PLAY_SCHEMAS.newPlayer, body);
    if (!cmd) return;
    try {
      const who = await this.refresh(socket);
      const nightId = await this.openNightId();
      if (who?.status === 'active' || !nightId) return this.reject(socket, 'newPlayer', 'notAllowed');
      this.pruneNewPlayers();
      // one pending new-player request per device
      for (const [id, r] of this.newPlayers) if (r.deviceTokenHash === socket.data.tokenHash) this.newPlayers.delete(id);
      const clean = (v: string | undefined) => (v && v.trim() ? v.trim() : null);
      const request: PendingNewPlayer = {
        id: randomBytes(16).toString('base64url'),
        nightId,
        deviceTokenHash: socket.data.tokenHash,
        names: { en: cmd.en.trim(), ar: clean(cmd.ar), hy: clean(cmd.hy) },
        pronoun: cmd.pronoun,
        expiresAt: Date.now() + NEW_PLAYER_TTL_MS,
      };
      this.newPlayers.set(request.id, request);
      socket.emit(SERVER_EVENTS.claimPending, { requestId: request.id, reason: 'newPlayer' });
      this.onPendingChanged?.(nightId);
    } catch (error) {
      this.fail(socket, 'newPlayer', error);
    }
  }

  /** "Cancel" while waiting: only the requesting device can withdraw its own request. */
  @SubscribeMessage(IDENTITY_EVENTS.cancelClaim)
  cancelClaim(@ConnectedSocket() socket: PlaySocket, @MessageBody() body: unknown): void {
    const cmd = this.parse(socket, 'cancelClaim', PLAY_SCHEMAS.cancelClaim, body);
    if (!cmd) return;
    const fresh = this.newPlayers.get(cmd.requestId);
    if (fresh && fresh.deviceTokenHash === socket.data.tokenHash) {
      this.newPlayers.delete(cmd.requestId);
      this.onPendingChanged?.(fresh.nightId);
      return;
    }
    const request = this.approvals.get(cmd.requestId);
    if (!request || request.status !== 'pending' || request.deviceTokenHash !== socket.data.tokenHash) return this.reject(socket, 'cancelClaim', 'notAllowed');
    for (const r of this.approvals.removeWhere((x) => x.id === request.id)) this.closed(r, 'cancelled');
    this.onPendingChanged?.(request.nightId);
  }

  /** Pending brand-new players of a night (for the authenticated host only). */
  pendingNewPlayers(nightId: string): PendingNewPlayer[] {
    this.pruneNewPlayers();
    return [...this.newPlayers.values()].filter((r) => r.nightId === nightId).map((r) => ({ ...r, names: { ...r.names } }));
  }

  hasNewPlayerRequest(requestId: string): boolean {
    this.pruneNewPlayers();
    return this.newPlayers.has(requestId);
  }

  /** Laptop approved a brand-new player: create the Player (free colour, no photo), then complete the claim. */
  async approveNewPlayer(requestId: string): Promise<'completed' | 'waitingForDevice' | null> {
    this.pruneNewPlayers();
    const r = this.newPlayers.get(requestId);
    if (!r) return null;
    this.newPlayers.delete(requestId); // single use
    const night = await this.nights.findById(r.nightId, { players: 1 }).lean<{ players: Types.ObjectId[] }>();
    const used = new Set((await this.players.find({ $or: [{ active: true }, { _id: { $in: night?.players ?? [] } }] }, { color: 1 }).lean()).map((p) => p.color.toUpperCase()));
    const free = NEW_PLAYER_COLORS.filter((c) => !used.has(c));
    const pool = free.length ? free : NEW_PLAYER_COLORS;
    const color = pool[Math.floor(Math.random() * pool.length)]!;
    const created = await this.players.create({ names: r.names, pronoun: r.pronoun, color, photo: null, active: true });
    const request = this.approvals.createRequest({ action: 'claimProfile', nightId: r.nightId, playerId: String(created._id), deviceTokenHash: r.deviceTokenHash });
    const proof = this.approvals.approve(request.id);
    if (!proof) return null;
    return this.completeHostApproval(request, proof);
  }

  rejectNewPlayer(requestId: string): boolean {
    const r = this.newPlayers.get(requestId);
    if (!r) return false;
    this.newPlayers.delete(requestId);
    this.nsp.to(`device:${r.deviceTokenHash}`).emit(SERVER_EVENTS.claimRejected, { requestId });
    return true;
  }

  /**
   * The public join list to every not-yet-joined device (anonymous or return-only). Return-only
   * devices additionally learn which player they may come back as (their own credential only).
   */
  async sendJoinView(build: (returnOnlyPlayerId: string | null) => unknown): Promise<void> {
    for (const remote of await this.nsp.in('join').fetchSockets()) {
      const socket = this.nsp.sockets.get(remote.id) as PlaySocket | undefined;
      if (!socket) continue;
      socket.emit(SERVER_EVENTS.view, build(socket.data.returnOnly ?? null));
    }
  }

  // ───────────────────────────── used by the host gateway / services

  /** Set by the host gateway: refresh the laptop's pending list. */
  onPendingChanged?: (nightId: string) => void;

  private async requesterSocket(deviceTokenHash: string): Promise<PlaySocket | null> {
    const sockets = await this.nsp.in(`device:${deviceTokenHash}`).fetchSockets();
    const local = sockets.map((s) => this.nsp.sockets.get(s.id)).find(Boolean) as PlaySocket | undefined;
    return local ?? null;
  }

  private async refreshDevicesOf(playerId: string): Promise<void> {
    for (const room of [`player:${playerId}`, `return:${playerId}`]) {
      for (const s of await this.nsp.in(room).fetchSockets()) {
        const local = this.nsp.sockets.get(s.id) as PlaySocket | undefined;
        if (local) await this.refresh(local);
      }
    }
  }

  /** Swap the session to the requesting device; old device(s) get `replaced` and are disconnected. */
  private async completeDeviceChange(request: PendingRequest, requester: PlaySocket, approval: { currentDeviceToken: string } | { host: HostApproval }): Promise<void> {
    const oldRoom = request.action === 'takeover' ? `player:${request.playerId}` : `return:${request.playerId}`;
    const oldSockets = (await this.nsp.in(oldRoom).fetchSockets()).map((s) => s.id);
    const result = await this.sessions.takeOver(request.nightId, request.playerId, requester.data.token, approval);
    if (result.transfer) await this.sessions.claim(request.nightId, request.playerId, requester.data.token); // come back on the new device
    for (const id of oldSockets) {
      const s = this.nsp.sockets.get(id);
      if (s && s.id !== requester.id) {
        s.emit(SERVER_EVENTS.replaced, { playerId: request.playerId });
        s.disconnect(true);
      }
    }
    // Everyone else still asking for this player asked the OLD device: those requests are over.
    for (const r of this.approvals.removeWhere((x) => x.nightId === request.nightId && x.playerId === request.playerId && x.deviceTokenHash !== requester.data.tokenHash)) this.closed(r, 'superseded');
    await this.refresh(requester);
    this.bridge?.changed();
  }

  /** Host approved a request: complete it for the requesting device (or keep the proof until it returns). */
  async completeHostApproval(request: PendingRequest, proof: HostApproval): Promise<'completed' | 'waitingForDevice'> {
    const requester = await this.requesterSocket(request.deviceTokenHash);
    if (request.action === 'takeover' || request.action === 'returnTransfer') {
      if (!requester) return 'waitingForDevice';
      await this.completeDeviceChange(request, requester, { host: proof });
      return 'completed';
    }
    if (!requester) {
      this.waiting.set(this.key(request.deviceTokenHash, request.playerId, request.action), { proof, expiresAt: request.expiresAt });
      return 'waitingForDevice';
    }
    const result = await this.sessions.claim(request.nightId, request.playerId, requester.data.token, proof);
    if (result.status === 'claimed' || result.status === 'resumed') {
      await this.refresh(requester);
      this.bridge?.changed();
    }
    return 'completed';
  }

  notifyRejected(request: PendingRequest): void {
    this.closed(request, 'rejected');
  }

  /** The laptop tried to approve a take-over / transfer whose asking phone is offline: drop it. */
  dropRequesterGone(request: PendingRequest): void {
    for (const r of this.approvals.removeWhere((x) => x.id === request.id)) this.closed(r, 'requesterGone');
  }

  /** Kicked from tonight / night ended: `removed` + disconnect every device of the player (or all). */
  async removePlayer(playerId: string | null, reason: 'kicked' | 'nightEnded', personal?: (playerId: string) => unknown): Promise<void> {
    const rooms = playerId ? [`player:${playerId}`, `return:${playerId}`] : null;
    const targets = rooms ? (await Promise.all(rooms.map((r) => this.nsp.in(r).fetchSockets()))).flat() : await this.nsp.fetchSockets();
    for (const t of targets) {
      const s = this.nsp.sockets.get(t.id) as PlaySocket | undefined;
      if (!s) continue;
      // End of night: each phone gets ONLY its own player's personal summary (stickers, champion or not).
      const owner = s.data.presence ?? s.data.returnOnly;
      const summary = personal && owner ? personal(owner) : null;
      s.emit(SERVER_EVENTS.removed, { reason, ...(summary ? { summary } : {}) });
      s.disconnect(true);
    }
  }

  /**
   * Sends a player's own view ONLY to devices whose session is, right now, the ACTIVE session of that
   * player (re-checked per device). Revoked, replaced, kicked, departed (return-only) or anonymous
   * devices never receive it — even if they were removed outside this gateway.
   */
  async sendPlayerView(playerId: string, view: unknown): Promise<void> {
    for (const remote of await this.nsp.in(`player:${playerId}`).fetchSockets()) {
      const socket = this.nsp.sockets.get(remote.id) as PlaySocket | undefined;
      if (!socket) continue;
      // Read-only session check (2026-12-08): delivering views must never change a socket's
      // identity or rooms — a check that lands in the middle of a leave/kick/take-over would
      // otherwise briefly un-identify the phone. Anything not ACTIVE right now simply gets nothing
      // (fail closed); identity and rooms change only through the device's own commands and the
      // explicit refreshes after joins, leaves, kicks and take-overs.
      const who = this.night.isReady ? await this.sessions.hello(socket.data.token) : null;
      if (who?.status === 'active' && who.playerId === playerId) socket.emit(SERVER_EVENTS.view, view);
    }
  }
}
