import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { DIAGNOSTIC_EVENTS, SERVER_EVENTS, type PingPayload, type PongPayload } from '@board-batikh/shared';
import type { Socket } from 'socket.io';

/**
 * Socket.IO entry point. Foundation only: connection bookkeeping + ping for the
 * connection-check screen. Identity, host/admin commands and game commands are wired
 * once host/admin protection is decided (see docs/CODE_PROGRESS.md).
 * CORS origins are configured on the adapter in main.ts.
 */
@WebSocketGateway({ path: '/socket.io' })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);
  private connected = 0;

  handleConnection(client: Socket): void {
    this.connected += 1;
    this.logger.log(`socket connected (${this.connected} open) id=${client.id}`);
  }

  handleDisconnect(client: Socket): void {
    this.connected = Math.max(0, this.connected - 1);
    this.logger.log(`socket disconnected (${this.connected} open) id=${client.id}`);
  }

  get openConnections(): number {
    return this.connected;
  }

  @SubscribeMessage(DIAGNOSTIC_EVENTS.ping)
  ping(@ConnectedSocket() client: Socket, @MessageBody() body: PingPayload | undefined): void {
    const clientSentAt = typeof body?.clientSentAt === 'number' ? body.clientSentAt : 0;
    const pong: PongPayload = { clientSentAt, serverTime: Date.now() };
    client.emit(SERVER_EVENTS.pong, pong);
  }
}
