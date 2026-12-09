import { Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayDisconnect, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter';
import { CHECK_IMAGE_ID } from '../photos/check-image';
import { PhotoUrlSigner } from '../photos/photo-urls';
import { DEVICE_ID, PrecheckService, STEP_KEYS } from './precheck.service';

type CheckSocket = Socket & { data: { device?: string } };
const Report = z
  .object({
    steps: z.record(z.enum(STEP_KEYS), z.enum(['ok', 'failed', 'skipped'])),
    browser: z.string().max(60),
    rttMs: z.number().min(0).max(60_000).optional(),
  })
  .strict();

/**
 * /check namespace — the pre-game connection check (anonymous, independent of /play and /host).
 * Same Socket.IO server, origin allow-list (CorsIoAdapter) and transport as the game, so a pass here
 * means the game's connection path works. Events: server `hello` (+ a signed test-image link and an
 * ack round-trip server→phone) · phone `probe` (ack = phone→server→phone) · phone `report`.
 * No player data is ever sent or accepted here.
 */
@WebSocketGateway({ namespace: '/check', path: '/socket.io' })
export class PrecheckGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger('Precheck');
  private readonly rate = new RateLimiter(40, 10_000);

  constructor(
    private readonly checks: PrecheckService,
    private readonly signer: PhotoUrlSigner,
  ) {}

  handleConnection(socket: CheckSocket): void {
    const device = (socket.handshake.auth as { device?: unknown } | undefined)?.device;
    if (typeof device !== 'string' || !DEVICE_ID.test(device)) {
      socket.emit('checkError', { code: 'badDevice' });
      socket.disconnect(true);
      return;
    }
    if (!this.checks.connect(device, socket.id)) {
      socket.emit('checkError', { code: 'full' });
      socket.disconnect(true);
      return;
    }
    socket.data.device = device;
    const sentAt = Date.now();
    // server → phone round trip (the phone must acknowledge) + the signed neutral test image
    socket.timeout(8000).emit('hello', { serverTime: sentAt, imageUrl: this.signer.url(CHECK_IMAGE_ID, 10 * 60_000) }, (err: Error | null) => {
      if (!err) this.checks.seen(device, Date.now() - sentAt);
    });
  }

  handleDisconnect(socket: CheckSocket): void {
    if (socket.data.device) this.checks.disconnect(socket.data.device, socket.id);
  }

  /** phone → server → phone round trip (Socket.IO acknowledgement). */
  @SubscribeMessage('probe')
  probe(@ConnectedSocket() socket: CheckSocket, @MessageBody() body: unknown): { n: number; serverTime: number } | { error: string } {
    if (!socket.data.device || !this.rate.hit(socket.id)) return { error: 'rate' };
    const n = typeof (body as { n?: unknown })?.n === 'number' ? (body as { n: number }).n : -1;
    this.checks.seen(socket.data.device);
    return { n, serverTime: Date.now() };
  }

  @SubscribeMessage('report')
  report(@ConnectedSocket() socket: CheckSocket, @MessageBody() body: unknown): { verified: boolean } | { error: string } {
    if (!socket.data.device || !this.rate.hit(socket.id)) return { error: 'rate' };
    const parsed = Report.safeParse(body);
    if (!parsed.success) return { error: 'invalid' };
    if (parsed.data.rttMs !== undefined) this.checks.seen(socket.data.device, parsed.data.rttMs);
    const verified = this.checks.report(socket.data.device, parsed.data.steps, parsed.data.browser.replace(/[^\w .()/-]/g, ''));
    if (verified) this.logger.log('A device passed the connection check');
    return { verified };
  }
}
