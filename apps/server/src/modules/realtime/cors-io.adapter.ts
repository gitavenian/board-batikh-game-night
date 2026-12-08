import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { IncomingMessage } from 'node:http';
import type { ServerOptions } from 'socket.io';
import { isAllowedOrigin } from '../auth/request-security';

/**
 * Socket.IO adapter (decided 2026-12-08): every handshake (all namespaces, every transport) must
 * come from one of the configured browser origins — checked server-side, a missing Origin is
 * refused. CORS credentials are allowed so the laptop's host cookie reaches the /host namespace.
 */
export class CorsIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly origins: string[],
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): unknown {
    return super.createIOServer(port, {
      ...options,
      cors: { origin: this.origins, credentials: true },
      allowRequest: (req: IncomingMessage, callback: (err: string | null | undefined, success: boolean) => void) => callback(null, isAllowedOrigin(req.headers.origin, this.origins)),
      maxHttpBufferSize: 64 * 1024, // commands are small; uploads go over HTTP
    });
  }
}
