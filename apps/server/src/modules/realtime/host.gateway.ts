import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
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
import { NIGHT_MODEL, type NightDoc } from '../night/schemas/night.schema';
import { PhotoUrlSigner } from '../photos/photo-urls';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
import type { HostBridge, HostGameEvent } from './bridge';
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
  /** The last End-night summary (shown on the laptop until it starts a new night). */
  /** End-of-night show kept for the laptop: projector summary + the shared step (pages 0…n-1, then n = champion). */
  private lastSummary: { games: unknown[]; perPage: number; pages: number; step: number } | null = null;
  private readonly perPage: number;
  /** LAN testing: the phones' join address for the QR code (null → the laptop page's own address). */
  private readonly joinUrl: string | null;

  constructor(
    private readonly hostSessions: HostSessionService,
    private readonly approvals: ApprovalService,
    private readonly night: NightService,
    private readonly play: PlayGateway,
    config: AppConfigService,
    private readonly photos: PhotoUrlSigner,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
  ) {
    this.rate = new RateLimiter(config.get('SOCKET_RATE_LIMIT'), 10_000);
    this.perPage = config.get('END_NIGHT_GAMES_PER_PAGE');
    const phoneOrigin = config.get('PHONE_WEB_ORIGIN');
    this.joinUrl = phoneOrigin ? `${phoneOrigin}/play` : null;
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
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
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
    const adminName = await this.adminName();
    // P2-5: crash-recovery notice — laptop host only (never in a phone or projector view)
    const recovery = this.bridge?.recoveryNotice ?? null; // only present while there is one
    if (!n) return { night: null, pending: [], joinUrl: this.joinUrl, adminName, ...(recovery ? { recovery } : {}), ...(this.lastSummary ? { summary: this.lastSummary } : {}) };
    const nightId = String(n._id);
    // Host-only details for the Approve / Reject bar (name, colour, avatar, hidden or brand-new).
    const requests = this.approvals.pending(nightId);
    const ids = [...new Set(requests.map((r) => r.playerId))].filter((id) => /^[0-9a-f]{24}$/.test(id));
    const docs = new Map((await this.players.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } }, { names: 1, color: 1, photo: 1, active: 1 }).lean()).map((p) => [String(p._id), p]));
    const pending = [];
    for (const r of requests) {
      const p = docs.get(r.playerId);
      const nightsPlayed = p ? await this.nights.countDocuments({ status: 'ended', isTest: false, players: p._id }) : 0;
      pending.push({
        requestId: r.id,
        action: r.action,
        playerId: r.playerId,
        expiresAt: r.expiresAt,
        name: p?.names.en ?? 'Unknown player',
        color: p?.color ?? '#D9D9D9',
        photoUrl: p?.photo ? this.photos.url(String(p.photo)) : null,
        hidden: p ? p.active === false : false,
        isNew: false,
        nightsPlayed,
      });
    }
    for (const r of this.play.pendingNewPlayers(nightId)) {
      pending.push({ requestId: r.id, action: 'newPlayer', playerId: null, expiresAt: r.expiresAt, name: r.names.en, color: '#D9D9D9', photoUrl: null, hidden: false, isNew: true, nightsPlayed: 0 });
    }
    return {
      night: { nightId, isTest: n.isTest, ending: !!n.ending, members: n.players.map(String), active: NightService.activePlayers(n) },
      pending,
      joinUrl: this.joinUrl,
      adminName,
      allowEdits: this.bridge?.allowEditsDefault ?? false,
      ...(recovery ? { recovery } : {}),
    };
  }

  /** One timer: re-sends the host view when the next pending request expires (so the bar drops it). */
  private expiryTimer: NodeJS.Timeout | null = null;

  /** The single admin player's English name (host-only; for the Start test night caption). */
  private async adminName(): Promise<string | null> {
    const admins = await this.players.find({ isAdmin: true }, { names: 1 }).limit(2).lean();
    return admins.length === 1 ? (admins[0]!.names.en ?? null) : null;
  }

  async broadcastHostView(): Promise<void> {
    const sockets = this.liveSockets();
    if (!sockets.length) return;
    const view = (await this.hostView()) as { pending: { expiresAt: number }[] };
    for (const s of sockets) s.emit(SERVER_EVENTS.hostView, view);
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    const next = Math.min(...view.pending.map((p) => p.expiresAt));
    if (Number.isFinite(next)) {
      this.expiryTimer = setTimeout(() => void this.broadcastHostView().catch(() => undefined), Math.max(0, next - Date.now()) + 250);
      this.expiryTimer.unref?.();
    }
  }

  /** Public projector view (never private data) — only to laptop sockets with a live session. */
  sendProjectorView(view: unknown): void {
    for (const s of this.liveSockets()) s.emit(SERVER_EVENTS.view, view);
  }

  /** Set by the gameplay bridge (realtime module). */
  bridge?: HostBridge;

  @SubscribeMessage(HOST_EVENTS.hostHello)
  async hostHello(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    if (!this.parse(socket, 'hostHello', HOST_SCHEMAS.hostHello, body)) return;
    socket.emit(SERVER_EVENTS.hostView, await this.hostView());
    this.bridge?.changed(); // the projector also gets the current public view
  }

  /** ⚙️ game commands (pause, skip round, score edit, end game, kick from this game) → the running game. */
  private async gameCommand(socket: HostSocket, event: HostGameEvent, body: Record<string, unknown>): Promise<void> {
    const name = event === 'kickGame' ? 'kick' : event;
    if (!this.bridge) return this.reject(socket, name, 'noActiveGame');
    try {
      const refusal = await this.bridge.hostCommand(event, body);
      if (refusal) this.reject(socket, name, refusal.code, refusal.message);
    } catch (error) {
      this.fail(socket, name, error);
    }
  }

  @SubscribeMessage(HOST_EVENTS.pause)
  async pause(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'pause', HOST_SCHEMAS.pause, body);
    if (cmd) await this.gameCommand(socket, 'pause', cmd);
  }

  @SubscribeMessage(HOST_EVENTS.setTimer)
  async setTimer(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'setTimer', HOST_SCHEMAS.setTimer, body);
    if (cmd) await this.gameCommand(socket, 'setTimer', cmd);
  }

  @SubscribeMessage(HOST_EVENTS.hostAddTime)
  async hostAddTime(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'hostAddTime', HOST_SCHEMAS.hostAddTime, body);
    if (cmd) await this.gameCommand(socket, 'hostAddTime', cmd);
  }

  @SubscribeMessage(HOST_EVENTS.skipRound)
  async skipRound(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'skipRound', HOST_SCHEMAS.skipRound, body);
    if (cmd) await this.gameCommand(socket, 'skipRound', cmd);
  }

  @SubscribeMessage(HOST_EVENTS.editScore)
  async editScore(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'editScore', HOST_SCHEMAS.editScore, body);
    if (cmd) await this.gameCommand(socket, 'editScore', cmd);
  }

  @SubscribeMessage(HOST_EVENTS.endGame)
  async endGame(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'endGame', HOST_SCHEMAS.endGame, body);
    if (cmd) await this.gameCommand(socket, 'endGame', cmd);
  }

  /** ⚙️ Connection check: ping every joined phone now (laptop only; delays + who is offline). */
  @SubscribeMessage(HOST_EVENTS.connectionCheck)
  async connectionCheck(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    if (!this.parse(socket, 'connectionCheck', HOST_SCHEMAS.connectionCheck, body)) return;
    try {
      const rows = await this.play.measurePing();
      socket.emit(SERVER_EVENTS.connectionReport, { measuredAt: Date.now(), rows });
    } catch (error) {
      this.fail(socket, 'connectionCheck', error);
    }
  }

  @SubscribeMessage(HOST_EVENTS.openNight)
  async openNight(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'openNight', HOST_SCHEMAS.openNight, body);
    if (!cmd) return;
    try {
      await this.night.openNight({ isTest: cmd.isTest });
      this.lastSummary = null;
      await this.broadcastHostView();
      this.bridge?.changed();
    } catch (error) {
      this.fail(socket, 'openNight', error);
    }
  }

  @SubscribeMessage(HOST_EVENTS.approvePlayer)
  async approvePlayer(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'approvePlayer', HOST_SCHEMAS.approvePlayer, body);
    if (!cmd) return;
    try {
      if (this.play.hasNewPlayerRequest(cmd.requestId)) {
        // brand-new player: created only now, then joined like any approved first claim
        if (!(await this.play.approveNewPlayer(cmd.requestId))) return this.reject(socket, 'approvePlayer', 'notAllowed', 'unknownOrUsed');
        await this.broadcastHostView();
        return;
      }
      const request = this.approvals.get(cmd.requestId);
      if (request?.status === 'pending' && (request.action === 'takeover' || request.action === 'returnTransfer') && !(await this.play.isDeviceConnected(request.deviceTokenHash))) {
        // the asking phone is offline: approving now could not move anything (it asks again when it is back)
        this.play.dropRequesterGone(request);
        await this.broadcastHostView();
        return this.reject(socket, 'approvePlayer', 'notAllowed', 'requesterGone');
      }
      const proof = request ? this.approvals.approve(cmd.requestId) : null; // single use; concurrent approvals → only one succeeds
      if (!request || !proof) {
        await this.broadcastHostView(); // idempotent: an already-handled request simply disappears from the list
        return this.reject(socket, 'approvePlayer', 'notAllowed', 'unknownOrUsed');
      }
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
    if (this.play.rejectNewPlayer(cmd.requestId)) {
      await this.broadcastHostView();
      return;
    }
    const request = this.approvals.get(cmd.requestId);
    if (!request || !this.approvals.reject(cmd.requestId)) {
      await this.broadcastHostView(); // idempotent: already decided / expired / superseded → the list just refreshes
      return this.reject(socket, 'rejectPlayer', 'notAllowed');
    }
    this.play.notifyRejected(request);
    await this.broadcastHostView();
  }

  @SubscribeMessage(HOST_EVENTS.kick)
  async kick(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'kick', HOST_SCHEMAS.kick, body);
    if (!cmd) return;
    if (cmd.scope === 'game') return this.gameCommand(socket, 'kickGame', { playerId: cmd.playerId }); // engine-level
    try {
      const n = await this.night.unfinishedNight();
      if (!n) return this.reject(socket, 'kick', 'notAllowed', 'noOpenNight');
      // In the running game: removed through the engine first (role passes on); its effect records the kick on the night.
      const viaGame = (await this.bridge?.kickTonight(cmd.playerId)) ?? false;
      if (!viaGame) await this.night.leave(n._id, cmd.playerId, { kickedTonight: true });
      await this.play.removePlayer(cmd.playerId, 'kicked');
      await this.broadcastHostView();
      this.bridge?.changed();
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
      if (cmd.isTest !== undefined) await this.night.setTestMode(n._id, cmd.isTest);
      if (cmd.allowEdits !== undefined) this.bridge?.nightSettings({ allowEdits: cmd.allowEdits });
      await this.broadcastHostView();
      this.bridge?.changed();
    } catch (error) {
      this.fail(socket, 'nightSettings', error);
    }
  }

  /** "Back" on the laptop right after Start night: removes tonight while nothing has happened yet. */
  @SubscribeMessage(HOST_EVENTS.cancelNight)
  async cancelNight(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    if (!this.parse(socket, 'cancelNight', HOST_SCHEMAS.cancelNight, body)) return;
    try {
      const n = await this.night.unfinishedNight();
      if (!n) return this.reject(socket, 'cancelNight', 'notAllowed', 'noOpenNight');
      await this.night.cancelNight(n._id);
      this.bridge?.nightEnded();
      await this.play.removePlayer(null, 'nightEnded');
      await this.broadcastHostView();
    } catch (error) {
      this.fail(socket, 'cancelNight', error);
    }
  }

  @SubscribeMessage(HOST_EVENTS.endNight)
  async endNight(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    if (!this.parse(socket, 'endNight', HOST_SCHEMAS.endNight, body)) return;
    try {
      const n = await this.night.unfinishedNight();
      if (!n || n.ending) return this.reject(socket, 'endNight', 'notAllowed', 'noOpenNight');
      // Summary first: a test night is deleted by the ending. Kept for the laptop until the next night.
      const summary = (await this.bridge?.nightEndSummary(String(n._id))) ?? null;
      await this.night.endNight(n._id); // idempotent + recoverable (startup recovery finishes an interrupted ending)
      const projector = summary?.projector as { games: unknown[] } | undefined;
      const pages = projector ? Math.ceil(projector.games.length / this.perPage) : 0;
      this.lastSummary = projector ? { ...projector, perPage: this.perPage, pages, step: 0 } : null; // no games → straight to the champion step
      this.bridge?.nightEnded(); // the night's live game (if any) ended with it
      await this.play.removePlayer(null, 'nightEnded', (playerId) => summary?.personal.get(playerId) ?? null);
      await this.broadcastHostView();
    } catch (error) {
      this.fail(socket, 'endNight', error);
    }
  }

  /** End-of-night Next ▶: advances only if pressed on the current step — double clicks / two laptop tabs never skip a page. */
  @SubscribeMessage(HOST_EVENTS.summaryNext)
  async summaryNext(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    const cmd = this.parse(socket, 'summaryNext', HOST_SCHEMAS.summaryNext, body);
    if (!cmd) return;
    const s = this.lastSummary;
    if (!s || cmd.at !== s.step || s.step >= s.pages) return;
    s.step += 1;
    await this.broadcastHostView();
  }

  /** P2-5: the laptop host dismisses the crash-recovery notice. */
  @SubscribeMessage(HOST_EVENTS.dismissRecoveryNotice)
  dismissRecoveryNotice(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): void {
    if (!this.parse(socket, 'dismissRecoveryNotice', HOST_SCHEMAS.dismissRecoveryNotice, body)) return;
    this.bridge?.dismissRecoveryNotice();
  }

  /** "Back to Start night": the end-of-night show is over — a reload no longer replays it. */
  @SubscribeMessage(HOST_EVENTS.dismissSummary)
  async dismissSummary(@ConnectedSocket() socket: HostSocket, @MessageBody() body: unknown): Promise<void> {
    if (!this.parse(socket, 'dismissSummary', HOST_SCHEMAS.dismissSummary, body)) return;
    if (!this.lastSummary) return;
    this.lastSummary = null;
    await this.broadcastHostView();
  }
}
