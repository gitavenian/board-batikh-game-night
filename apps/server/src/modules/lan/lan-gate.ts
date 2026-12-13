import { createServer, type Server as NetServer, type Socket } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import { isPrivateIPv4 } from '../../config/env.schema';

/**
 * SERVER gate (LAN mode, P1-5 — 2026-12-13). The game server itself listens on 127.0.0.1 only; phones
 * reach it through this second listener bound ONLY to the approved private Wi-Fi address.
 *
 * Accepted sockets are handed to the Nest/Socket.IO HTTP server with `httpServer.emit('connection',
 * socket)` — the documented way to inject a connection. The SAME socket object is used, so
 * `req.socket.remoteAddress` stays the phone's real address and every laptop-only check
 * (`isLoopback(remoteAddress)` in the host guard / host socket auth) keeps working. A TCP proxy is
 * deliberately NOT used: it would make every phone look like 127.0.0.1.
 *
 * close(): stop listening AND destroy every socket accepted through the gate (laptop loopback
 * connections never pass through here, so they are untouched). open(): listen again, same IP only.
 */
export interface LanGateOptions {
  ip: string;
  port: number;
  target: HttpServer;
  /** Automated tests only: allows 127.0.0.1. Refused unless running under vitest / NODE_ENV=test. */
  allowLoopbackForTests?: boolean;
}

export function lanGateIpProblem(ip: string, allowLoopbackForTests = false): string | null {
  const testRun = process.env.NODE_ENV === 'test' || !!process.env.VITEST;
  if (allowLoopbackForTests && testRun && ip === '127.0.0.1') return null;
  if (!isPrivateIPv4(ip)) return `BB_LAN_GATE_IP (${ip}) must be a private IPv4 address (10.x, 172.16–31.x or 192.168.x)`;
  return null;
}

export class LanGate {
  private server: NetServer | null = null;
  private readonly sockets = new Set<Socket>();
  readonly ip: string;
  readonly port: number;
  private readonly target: HttpServer;

  constructor(options: LanGateOptions) {
    const problem = lanGateIpProblem(options.ip, options.allowLoopbackForTests === true);
    if (problem) throw new Error(problem);
    if (!Number.isInteger(options.port) || options.port <= 0) throw new Error('LAN gate port must be a positive integer');
    this.ip = options.ip;
    this.port = options.port;
    this.target = options.target;
  }

  get isOpen(): boolean {
    return this.server !== null;
  }

  get connections(): number {
    return this.sockets.size;
  }

  open(): Promise<void> {
    if (this.server) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const server = createServer((socket) => {
        if (this.server !== server) {
          socket.destroy();
          return;
        }
        this.sockets.add(socket);
        socket.once('close', () => this.sockets.delete(socket));
        // Same socket object → remoteAddress / remotePort are the phone's own.
        this.target.emit('connection', socket);
      });
      const onError = (error: Error) => {
        server.close();
        reject(error);
      };
      server.once('error', onError);
      server.listen({ host: this.ip, port: this.port, exclusive: true }, () => {
        server.off('error', onError);
        server.on('error', () => undefined);
        this.server = server;
        resolve();
      });
    });
  }

  /** Stops listening and destroys every gate connection. Resolves with how many were cut off. */
  close(): Promise<number> {
    const server = this.server;
    this.server = null;
    const cut = this.sockets.size;
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    if (!server) return Promise.resolve(cut);
    return new Promise((resolve) => server.close(() => resolve(cut)));
  }
}
