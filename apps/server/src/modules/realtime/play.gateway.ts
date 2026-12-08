import { Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { GAME_EVENTS, HOST_EVENTS, IDENTITY_EVENTS, LOBBY_EVENTS, SERVER_EVENTS, type RejectionCode } from '@board-batikh/shared';
import type { Namespace, Socket } from 'socket.io';
import type { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';
import { ApprovalService, type PendingRequest } from '../auth/approval.service';
import { RateLimiter } from '../auth/rate-limiter';
import type { HostApproval } from '../night/host-authorizer';
import { NightError, NightService } from '../night/night.service';
import { SessionService } from '../night/session.service';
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

type PlaySocket = Socket & { data: { token: string; tokenHash: string; identity?: string; presence?: string } };
const GAMEPLAY = new Set<string>([...Object.values(GAME_EVENTS), ...Object.values(LOBBY_EVENTS)]);
const HOST_ONLY = new Set<string>(Object.values(HOST_EVENTS));
const HANDLED = new Set<string>([IDENTITY_EVENTS.claimPlayer, IDENTITY_EVENTS.confirmTakeover, IDENTITY_EVENTS.approveTakeover, IDENTITY_EVENTS.rejectTakeover, IDENTITY_EVENTS.leaveNight, 'ping']);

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
    }
    return who;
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
        const request = this.approvals.createRequest({ action: need.hostAction!, nightId, playerId: cmd.playerId, deviceTokenHash: socket.data.tokenHash });
        socket.emit(SERVER_EVENTS.claimPending, { requestId: request.id, reason: result.reason });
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
      const request = this.approvals.createRequest({ action, nightId, playerId: cmd.playerId, deviceTokenHash: socket.data.tokenHash });
      this.nsp.to(action === 'takeover' ? `player:${cmd.playerId}` : `return:${cmd.playerId}`).emit(SERVER_EVENTS.takeoverRequest, { requestId: request.id });
      socket.emit(SERVER_EVENTS.claimPending, { requestId: request.id, reason: action });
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
      if (!requester) return this.reject(socket, 'approveTakeover', 'notAllowed', 'requesterGone');
      if (!this.approvals.approve(request.id, { action: expected, playerId: who.playerId })) return this.reject(socket, 'approveTakeover', 'notAllowed'); // single use
      await this.completeDeviceChange(request, requester, { currentDeviceToken: socket.data.token });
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
    if (!who || !request || request.playerId !== who.playerId || !['takeover', 'returnTransfer'].includes(request.action)) return this.reject(socket, 'rejectTakeover', 'notAllowed');
    if (this.approvals.reject(request.id)) this.nsp.to(`device:${request.deviceTokenHash}`).emit(SERVER_EVENTS.claimRejected, { requestId: request.id });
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
    this.nsp.to(`device:${request.deviceTokenHash}`).emit(SERVER_EVENTS.claimRejected, { requestId: request.id });
  }

  /** Kicked from tonight / night ended: `removed` + disconnect every device of the player (or all). */
  async removePlayer(playerId: string | null, reason: 'kicked' | 'nightEnded'): Promise<void> {
    const rooms = playerId ? [`player:${playerId}`, `return:${playerId}`] : null;
    const targets = rooms ? (await Promise.all(rooms.map((r) => this.nsp.in(r).fetchSockets()))).flat() : await this.nsp.fetchSockets();
    for (const t of targets) {
      const s = this.nsp.sockets.get(t.id);
      if (!s) continue;
      s.emit(SERVER_EVENTS.removed, { reason });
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
