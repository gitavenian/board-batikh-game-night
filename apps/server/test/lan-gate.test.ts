import { EventEmitter, once } from 'node:events';
import { createServer as createHttpServer, type IncomingMessage, type Server as HttpServer } from 'node:http';
import { connect, createServer, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { Server as IoServer } from 'socket.io';
import { io as ioClient } from 'socket.io-client';
import { dispatch, createLiveGame, seededRng, type Actor, type LiveGame } from '../src/modules/engine';
import { attachLanControl, type IpcChannel, type LanGateAck } from '../src/modules/lan/lan-control';
import { LanGate, lanGateIpProblem } from '../src/modules/lan/lan-gate';
import { LanPauseService } from '../src/modules/lan/lan-pause.service';
import type { GameplayBridge } from '../src/modules/realtime/gameplay.bridge';
import { sampleGame, type SampleState } from './engine/sample-game';

/** SERVER LAN gate (P1-5) — loopback only, via the test override; no database. */

const freePort = async (): Promise<number> => {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address() as { port: number };
  await new Promise((r) => s.close(r));
  return port;
};
const connectTo = (port: number) =>
  new Promise<Socket>((resolve, reject) => {
    const c = connect({ host: '127.0.0.1', port });
    c.once('connect', () => resolve(c));
    c.once('error', reject);
  });

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

/** An HTTP server standing in for Nest's: reports what the request socket looks like. */
async function target(): Promise<{ http: HttpServer; injected: Socket[]; requests: IncomingMessage[] }> {
  const injected: Socket[] = [];
  const requests: IncomingMessage[] = [];
  const http = createHttpServer((req, res) => {
    requests.push(req);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ remoteAddress: req.socket.remoteAddress, remotePort: req.socket.remotePort }));
  });
  http.on('connection', (s: Socket) => injected.push(s));
  http.listen(0, '127.0.0.1'); // the "real" server stays on loopback
  await once(http, 'listening');
  cleanups.push(() => new Promise((r) => http.close(r)));
  cleanups.push(() => http.closeAllConnections());
  return { http, injected, requests };
}

const httpGet = async (port: number): Promise<{ body: { remoteAddress: string; remotePort: number }; client: Socket }> => {
  const client = await connectTo(port);
  client.write('GET / HTTP/1.1\r\nHost: 192.168.50.10:4000\r\nConnection: keep-alive\r\n\r\n');
  let raw = '';
  while (!raw.includes('}')) raw += String((await once(client, 'data'))[0]);
  return { body: JSON.parse(raw.slice(raw.indexOf('{'))) as { remoteAddress: string; remotePort: number }, client };
};

describe('LanGate address validation', () => {
  it('only private IPv4 — never 0.0.0.0, loopback, public, CGNAT; loopback only with the test flag under vitest', () => {
    for (const ip of ['0.0.0.0', '127.0.0.1', '8.8.8.8', '100.64.0.1', '169.254.1.1', '::', 'localhost', '192.168.1.300']) expect(lanGateIpProblem(ip), ip).not.toBeNull();
    for (const ip of ['192.168.50.10', '10.1.2.3', '172.16.0.9']) expect(lanGateIpProblem(ip), ip).toBeNull();
    expect(lanGateIpProblem('127.0.0.1', true)).toBeNull(); // VITEST is set here
    expect(lanGateIpProblem('0.0.0.0', true)).not.toBeNull(); // the flag only ever allows 127.0.0.1
    expect(() => new LanGate({ ip: '0.0.0.0', port: 4000, target: createHttpServer() })).toThrow(/private IPv4/);
  });
});

describe('LanGate pass-through (laptop-only security keeps the REAL remote address)', () => {
  it('hands the very same socket to the HTTP server: remotePort = the client\'s own port (no proxy hop)', async () => {
    const { http, injected, requests } = await target();
    const port = await freePort();
    const gate = new LanGate({ ip: '127.0.0.1', port, target: http, allowLoopbackForTests: true });
    cleanups.push(() => gate.close());
    await gate.open();

    const { body, client } = await httpGet(port);
    // A TCP proxy would show the proxy's own ephemeral port; pass-through shows the client's port.
    expect(body.remotePort).toBe(client.localPort);
    expect(body.remoteAddress).toBe(client.localAddress);
    expect(requests[0]!.socket).toBe(injected[0]); // same socket object
    expect(injected[0]!.localPort).toBe(port); // accepted on the gate's listener, not the loopback one
    client.destroy();
  });

  it('close() destroys gate connections and refuses new ones; loopback connections are untouched; open() accepts again', async () => {
    const { http } = await target();
    const loopPort = (http.address() as { port: number }).port;
    const port = await freePort();
    const gate = new LanGate({ ip: '127.0.0.1', port, target: http, allowLoopbackForTests: true });
    cleanups.push(() => gate.close());
    await gate.open();

    const viaGate = (await httpGet(port)).client;
    const laptop = (await httpGet(loopPort)).client; // a direct loopback connection (the laptop)
    expect(gate.connections).toBe(1);
    const cut = once(viaGate, 'close');
    expect(await gate.close()).toBe(1);
    await cut;
    expect(gate.isOpen).toBe(false);
    await expect(connectTo(port)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    expect(laptop.destroyed).toBe(false);
    laptop.write('GET / HTTP/1.1\r\nHost: localhost:4000\r\n\r\n');
    expect(String((await once(laptop, 'data'))[0])).toContain('200 OK');
    laptop.destroy();

    await gate.open();
    const again = await httpGet(port);
    expect(again.body.remotePort).toBe(again.client.localPort);
    again.client.destroy();
  });

  it('Socket.IO (websocket upgrade) works through the gate, sees the real address and is cut on close', async () => {
    const { http } = await target();
    const io = new IoServer(http);
    cleanups.push(() => io.close());
    const port = await freePort();
    const gate = new LanGate({ ip: '127.0.0.1', port, target: http, allowLoopbackForTests: true });
    cleanups.push(() => gate.close());
    await gate.open();
    const seen = new Promise<{ address: string; port: number | undefined }>((resolve) =>
      io.on('connection', (s) => resolve({ address: s.handshake.address, port: s.request.socket.remotePort })),
    );
    const client = ioClient(`http://127.0.0.1:${port}`, { transports: ['websocket'], reconnection: false });
    cleanups.push(() => client.close());
    await new Promise<void>((resolve) => client.once('connect', () => resolve()));
    const info = await seen;
    expect(info.address).toBe('127.0.0.1');
    expect(gate.connections).toBe(1);
    const gone = new Promise<void>((resolve) => client.once('disconnect', () => resolve()));
    await gate.close();
    await gone;
  });
});

describe('IPC control (launcher ↔ server)', () => {
  class FakeChannel extends EventEmitter {
    sent: LanGateAck[] = [];
    connected = true;
    send = (m: unknown) => this.sent.push(m as LanGateAck);
  }
  const fakeGate = () => {
    const g = { isOpen: false, ip: '192.168.50.10', port: 4000, calls: [] as string[], open: async () => void (g.calls.push('open'), (g.isOpen = true)), close: async () => (g.calls.push('close'), (g.isOpen = false), 2) };
    return g;
  };
  const settle = () => new Promise((r) => setTimeout(r, 10));

  it('with a channel: waits CLOSED, sends ready; close → cut first, then pause, ack; open → ack', async () => {
    const gate = fakeGate();
    const order: string[] = [];
    const ch = new FakeChannel();
    const mode = await attachLanControl(ch as unknown as IpcChannel, {
      gate: { ...gate, open: async () => (order.push('open'), gate.open()), close: async () => (order.push('close'), gate.close()) } as never,
      pause: async () => (order.push('pause'), 'paused'),
      log: () => undefined,
    });
    expect(mode).toBe('ipc');
    expect(gate.isOpen).toBe(false);
    expect(ch.sent).toEqual([{ type: 'lan-gate', state: 'ready' }]);
    ch.emit('message', { type: 'lan-gate', action: 'open' });
    await settle();
    expect(ch.sent.at(-1)).toEqual({ type: 'lan-gate', state: 'open' });
    ch.emit('message', { type: 'lan-gate', action: 'close' });
    await settle();
    expect(order).toEqual(['open', 'close', 'pause']);
    expect(ch.sent.at(-1)).toEqual({ type: 'lan-gate', state: 'closed', cut: 2, pause: 'paused' });
    ch.emit('message', { type: 'something-else', action: 'open' }); // ignored
    await settle();
    expect(order).toEqual(['open', 'close', 'pause']);
  });

  it('launcher gone (IPC disconnect) → gate closed for good; later open refused', async () => {
    const gate = fakeGate();
    const ch = new FakeChannel();
    await attachLanControl(ch as unknown as IpcChannel, { gate: gate as never, pause: async () => 'noGame', log: () => undefined });
    ch.emit('message', { type: 'lan-gate', action: 'open' });
    await settle();
    expect(gate.isOpen).toBe(true);
    ch.emit('disconnect');
    await settle();
    expect(gate.isOpen).toBe(false);
    ch.emit('message', { type: 'lan-gate', action: 'open' });
    await settle();
    expect(gate.isOpen).toBe(false);
    expect(ch.sent.at(-1)).toMatchObject({ state: 'error', action: 'open' });
  });

  it('a pause failure never keeps the gate open', async () => {
    const gate = fakeGate();
    const ch = new FakeChannel();
    await attachLanControl(ch as unknown as IpcChannel, { gate: gate as never, pause: async () => Promise.reject(new TypeError('x')), log: () => undefined });
    ch.emit('message', { type: 'lan-gate', action: 'open' });
    ch.emit('message', { type: 'lan-gate', action: 'close' });
    await settle();
    expect(gate.isOpen).toBe(false);
    expect(ch.sent.at(-1)).toMatchObject({ state: 'closed', pause: 'failed: TypeError' });
  });

  it('without a channel (dev / manual start) the gate opens at once (still IP-bound by LanGate itself)', async () => {
    const gate = fakeGate();
    expect(await attachLanControl(null, { gate: gate as never, pause: async () => 'noGame', log: () => undefined })).toBe('standalone');
    expect(gate.isOpen).toBe(true);
  });
});

describe('network pause (host Pause path) and no silent resume', () => {
  it('LanPauseService uses the host pause command only when a game runs unpaused', async () => {
    const calls: unknown[] = [];
    let info: { paused: string | null; finished: boolean } | null = null;
    const bridge = { hostGameInfo: () => info, hostCommand: async (e: string, b: unknown) => (calls.push([e, b]), null) } as unknown as GameplayBridge;
    const svc = new LanPauseService(bridge);
    expect(await svc.pauseForNetwork()).toBe('noGame');
    info = { paused: null, finished: true };
    expect(await svc.pauseForNetwork()).toBe('noGame');
    info = { paused: 'disconnect', finished: false };
    expect(await svc.pauseForNetwork()).toBe('alreadyPaused');
    info = { paused: null, finished: false };
    expect(await svc.pauseForNetwork()).toBe('paused');
    expect(calls).toEqual([['pause', { reason: 'host' }]]);
  });

  it('engine: host pause → every phone drops → all reconnect → still paused until an explicit Resume', () => {
    const P = ['p1', 'p2', 'p3'];
    let now = 1_000_000;
    const deps = () => ({ now, rng: seededRng(5) });
    const SYS: Actor = { kind: 'system' };
    const run = (live: LiveGame<SampleState>, actor: Actor, cmd: Parameters<typeof dispatch>[3]) => {
      const r = dispatch(sampleGame, live, actor, cmd, deps());
      if (!r.ok) throw new Error(r.code);
      return r.live as LiveGame<SampleState>;
    };
    let live = createLiveGame(sampleGame, { players: P, joinOrder: P, starter: 'p1', settings: { writeSeconds: 60, target: 3 } as never, engine: {} }, deps());
    live = run(live, { kind: 'player', playerId: 'p1' }, { type: 'next' });
    live = run(live, { kind: 'host' }, { type: 'pause', reason: 'host' }); // the gate closed
    for (const p of P) live = run(live, SYS, { type: 'disconnected', playerId: p });
    now += 10_000;
    for (const p of P) live = run(live, SYS, { type: 'reconnected', playerId: p });
    expect(live.paused).toEqual({ reason: 'host' });
    expect(live.disconnects).toEqual([]);
    now += 60_000;
    expect(dispatch(sampleGame, live, SYS, { type: 'tick' }, deps()).ok).toBe(false); // timer frozen, nothing due
    live = run(live, { kind: 'player', playerId: 'p2' }, { type: 'resume' }); // only an explicit Resume continues
    expect(live.paused).toBeNull();
  });
});
