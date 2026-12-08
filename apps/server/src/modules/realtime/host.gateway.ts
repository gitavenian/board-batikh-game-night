import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { HOST_EVENTS, SERVER_EVENTS, type RejectionCode } from '@board-batikh/shared';
import type { Namespace, Socket } from 'socket.io';
import type { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';
import { ApprovalService } from '../auth/approval.service';
import { hostSessionKey, HostSessionService } from '../auth/host-session.service';
import { RateLimiter } from '../auth/rate-limiter';
import { HOST_COOKIE, isLoopback, parseCookies } from '../auth/request-security';
import { NightError, NightService } from '../night/night.service';
import { HOST_SCHEMAS } from './command-schemas';
import { PlayGateway } from './play.gateway';

/**
 * Laptop (/host = projector + ⚙️) — decided 2026-12-08.
 *  - Handshake: allowed Origin (adapter) + the authenticated host session cookie; laptop mode also
 *    requires the laptop's own loopback address.
 *  - Every command: rate limit, strict payload schema, host session re-validated (expiry/logout).
 *  - Room `projector`: receives only public projector views.
 */

type HostSocket = Socket & { data: { hostToken: string; hostKey: string } };

/**
 * Handshake check for /host (exported for tests): laptop mode → loopback socket address only;
 * a valid host session cookie. Returns the session token, or null (connection refused).
 */
export function authorizeHostHandshake(handshake: { address: string; headers: { cookie?: string } }, sessions: HostSessionService): string | null {
  if (sessions.config.mode === 'laptop' && !isLoopback(handshake.address)) return null;
  const token = parseCookies(handshake.headers.cookie)[HOST_COOKIE];
  return token && sessions.validate(token) ? token : null;
}

@WebSocketGateway({ namespace: '/host', path: '/socket.io' })
export class HostGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  @WebSocketServer() private nsp!: Namespace;
  private readonly logger = new Logger('HostGateway');
  private readonly rate: RateLimiter;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly hostSessions: HostSessionService,
    private readonly approvals: ApprovalService,
    private readonly night: NightService,
    private readonly play: PlayGateway,
    config: AppConfigService,
  ) {
    this.rate = new RateLimiter(config.get('SOCKET_RATE_LIMIT'), 10_000);
    this.play.onPendingChanged = () => void this.broadcastHostView();
    // Logout / expiry: cut the laptop's sockets off immediately (no further host data).
    this.hostSessions.onRevoked((key) => this.disconnectSession(key));
  }

  private disconnectSession(key: string): void {
    for (const socket of this.nsp?.sockets.values() ?? []) {
      if ((socket as HostSocket).data.hostKey !== key) continue;
      socket.emit(SERVER_EVENTS.removed, { reason: 'signedOut' });
      socket.disconnect(true);
    }
  }

  /** Host sockets whose session is still live (never touches the idle timer). */
  private liveSockets(): HostSocket[] {
    this.hostSessions.sweep();
    return [...(this.nsp?.sockets.values() ?? [])].filter((s) => this.hostSessions.isLive((s as HostSocket).data.hostKey)) as HostSocket[];
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  afterInit(nsp: Namespace): void {
    nsp.use((socket, next) => {
      const token = authorizeHostHandshake({ address: socket.handshake.address, headers: { cookie: socket.handshake.headers.cookie } }, this.hostSessions);
      if (!token) return next(new Error('unauthorized'));
      (socket as HostSocket).data.hostToken = token;
      (socket as HostSocket).data.hostKey = hostSessionKey(token);
      next();
    });
    this.sweepTimer = setInterval(() => this.hostSessions.sweep(), 30_000); // expired sessions lose their sockets
    this.sweepTimer.unref();
  }

  handleConnection(socket: HostSocket): void {
    void socket.join('projector');
  }

  handleDisconnect(socket: HostSocket): void {
    this.rate.reset(socket.id);
  }

  private reject(socket: Socket, event: string, code: RejectionCode, message?: string): void {
    socket.emit(SERVER_EVENTS.rejected, { code, event, ...(message ? { message } : {}) });
  }

  /** Rate limit + schema + host session still valid (else signed out and disconnected). */
  private parse<S extends z.ZodTypeAny>(socket: HostSocket, event: string, schema: S, body: unknown): z.infer<S> | null {
    if (!this.hostSessions.validate(socket.data.hostToken)) {
      socket.emit(SERVER_EVENTS.removed, { reason: 'signedOut' });
      socket.disconnect(true);
      return null;
    }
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

  private fail(socket: Socket, event: string, error: unknown): void {
    if (error instanceof NightError) return this.reject(socket, event, 'notAllowed', error.code);
    this.logger.warn(`${event} failed (${(error as Error).name})`); // no messages: they may contain identifiers
    this.reject(socket, event, 'notAllowed');
  }

  private async hostView(): Promise<unknown> {
    const n = await this.night.unfinishedNight();
    if (!n) return { night: null, pending: [] };
    const nightId = String(n._id);
    return {
      night: { nightId, isTest: n.isTest, ending: !!n.ending, members: n.players.map(String), active: NightService.activePlayers(n) },
      pending: this.approvals.pending(nightId).map((r) => ({ requestId: r.id, action: r.action, playerId: r.playerId, expiresAt: r.expiresAt })),
    };
  }

  async broadcastHostView(): Promise<void> {
    const sockets = this.liveSockets();
    if (!sockets.length) return;
    const view = await this.hostView();
    for (const s of sockets) s.emit(SERVER_EVENTS.hostView, view);
  }

  /** Public projector view (never private data) — only to laptop sockets with a live session. */
  sendProjectorView(view: unknown): void {
    for (const s of this.liveSockets()) s.emit(SERVER_EVENTS.view, view);
  }

  @SubscribeMessage(HOST_EVENTS.hostHello)
  async hostHello(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    if (!this.parse(socket, 'hostHello', HOST_SCHEMAS.hostHello, body)) return;
    socket.emit(SERVER_EVENTS.hostView, await this.hostView());
  }

  @SubscribeMessage(HOST_EVENTS.openNight)
  async openNight(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'openNight', HOST_SCHEMAS.openNight, body);
    if (!cmd) return;
    try {
      await this.night.openNight({ isTest: cmd.isTest });
      await this.broadcastHostView();
    } catch (error) {
      this.fail(socket, 'openNight', error);
    }
  }

  @SubscribeMessage(HOST_EVENTS.approvePlayer)
  async approvePlayer(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'approvePlayer', HOST_SCHEMAS.approvePlayer, body);
    if (!cmd) return;
    try {
      const request = this.approvals.get(cmd.requestId);
      const proof = request ? this.approvals.approve(cmd.requestId) : null; // single use; concurrent approvals → only one succeeds
      if (!request || !proof) return this.reject(socket, 'approvePlayer', 'notAllowed', 'unknownOrUsed');
      await this.play.completeHostApproval(request, proof);
      await this.broadcastHostView();
    } catch (error) {
      this.fail(socket, 'approvePlayer', error);
    }
  }

  @SubscribeMessage(HOST_EVENTS.rejectPlayer)
  async rejectPlayer(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'rejectPlayer', HOST_SCHEMAS.rejectPlayer, body);
    if (!cmd) return;
    const request = this.approvals.get(cmd.requestId);
    if (!request || !this.approvals.reject(cmd.requestId)) return this.reject(socket, 'rejectPlayer', 'notAllowed');
    this.play.notifyRejected(request);
    await this.broadcastHostView();
  }

  @SubscribeMessage(HOST_EVENTS.kick)
  async kick(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'kick', HOST_SCHEMAS.kick, body);
    if (!cmd) return;
    if (cmd.scope === 'game') return this.reject(socket, 'kick', 'noActiveGame'); // engine-level, not wired yet
    try {
      const n = await this.night.unfinishedNight();
      if (!n) return this.reject(socket, 'kick', 'notAllowed', 'noOpenNight');
      await this.night.leave(n._id, cmd.playerId, { kickedTonight: true });
      await this.play.removePlayer(cmd.playerId, 'kicked');
      await this.broadcastHostView();
    } catch (error) {
      this.fail(socket, 'kick', error);
    }
  }

  @SubscribeMessage(HOST_EVENTS.nightSettings)
  async nightSettings(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'nightSettings', HOST_SCHEMAS.nightSettings, body);
    if (!cmd) return;
    try {
      const n = await this.night.unfinishedNight();
      if (!n) return this.reject(socket, 'nightSettings', 'notAllowed', 'noOpenNight');
      await this.night.setTestMode(n._id, cmd.isTest);
      await this.broadcastHostView();
    } catch (error) {
      this.fail(socket, 'nightSettings', error);
    }
  }

  @SubscribeMessage(HOST_EVENTS.endNight)
  async endNight(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    if (!this.parse(socket, 'endNight', HOST_SCHEMAS.endNight, body)) return;
    try {
      const n = await this.night.unfinishedNight();
      if (!n) return this.reject(socket, 'endNight', 'notAllowed', 'noOpenNight');
      await this.night.endNight(n._id);
      await this.play.removePlayer(null, 'nightEnded');
      await this.broadcastHostView();
    } catch (error) {
      this.fail(socket, 'endNight', error);
    }
  }
}
