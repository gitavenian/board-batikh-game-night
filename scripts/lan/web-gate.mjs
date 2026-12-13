/**
 * WEB gate (launcher process): a raw TCP listener bound ONLY to the approved private IP that pipes
 * every accepted phone connection to the web app on 127.0.0.1. Bytes are passed through untouched, so
 * the Host header stays "<ip>:3000" and /host, /admin, /hostcheck still answer 404 to phones.
 *
 * close(): stop listening AND destroy every piped connection (both sides) — phones are cut off at once.
 * open():  listen again on the same IP:port only.
 * The web app itself never decides laptop-only access by remote address (only by Host header), and the
 * game server is NOT behind this gate (it has its own in-process gate, see apps/server/src/modules/lan).
 */
import net from 'node:net';
import { gateIpProblem } from './net.mjs';

export class WebGate {
  /**
   * @param {{ ip: string, port: number, upstreamHost?: string, upstreamPort: number, allowLoopbackForTests?: boolean, log?: (s: string) => void }} o
   */
  constructor(o) {
    const problem = gateIpProblem(o.ip, { allowLoopbackForTests: o.allowLoopbackForTests === true });
    if (problem) throw new Error(`web gate refused: ${problem}`);
    if (!Number.isInteger(o.port) || !Number.isInteger(o.upstreamPort)) throw new Error('web gate refused: ports must be integers');
    this.ip = o.ip;
    this.port = o.port;
    this.upstreamHost = o.upstreamHost ?? '127.0.0.1';
    if (this.upstreamHost !== '127.0.0.1') throw new Error('web gate refused: the upstream must be 127.0.0.1');
    this.upstreamPort = o.upstreamPort;
    this.log = o.log ?? (() => undefined);
    this.server = null;
    this.sockets = new Set();
  }

  get isOpen() {
    return this.server !== null;
  }

  /** The port actually listened on (tests use port 0), or null while closed. */
  get boundPort() {
    return this.server?.address()?.port ?? null;
  }

  get connections() {
    return this.sockets.size;
  }

  track(socket) {
    this.sockets.add(socket);
    socket.once('close', () => this.sockets.delete(socket));
    socket.on('error', () => socket.destroy());
  }

  open() {
    if (this.server) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const server = net.createServer({ allowHalfOpen: false }, (client) => {
        if (this.server !== server) {
          client.destroy();
          return;
        }
        const upstream = net.connect({ host: this.upstreamHost, port: this.upstreamPort });
        this.track(client);
        this.track(upstream);
        client.once('close', () => upstream.destroy());
        upstream.once('close', () => client.destroy());
        client.pipe(upstream);
        upstream.pipe(client);
      });
      const onError = (error) => {
        server.close();
        reject(error);
      };
      server.once('error', onError);
      // exclusive: never share the port with another process; bound to the approved IP only
      server.listen({ host: this.ip, port: this.port, exclusive: true }, () => {
        server.off('error', onError);
        server.on('error', (error) => this.log(`web gate error: ${error.message}`));
        this.server = server;
        resolve();
      });
    });
  }

  /** Stops listening and destroys every piped connection. Resolves with the number cut off. */
  close() {
    const server = this.server;
    this.server = null;
    const cut = this.sockets.size;
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    if (!server) return Promise.resolve(cut);
    return new Promise((resolve) => server.close(() => resolve(cut)));
  }
}
