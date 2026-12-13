// WEB gate integration on LOOPBACK ONLY (test override allowLoopbackForTests); fake upstream on 127.0.0.1.
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebGate } from '../web-gate.mjs';

const freePort = async () => {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
};
const connect = (port) =>
  new Promise((resolve, reject) => {
    const c = net.connect({ host: '127.0.0.1', port });
    c.once('connect', () => resolve(c));
    c.once('error', reject);
  });
const roundTrip = async (c, msg) => {
  c.write(msg);
  const [data] = await once(c, 'data');
  return String(data);
};

test('refuses 0.0.0.0, public, CGNAT, and loopback without the test flag; upstream must be loopback', () => {
  for (const ip of ['0.0.0.0', '8.8.8.8', '100.64.0.1', '127.0.0.1', '::', 'localhost']) assert.throws(() => new WebGate({ ip, port: 3000, upstreamPort: 3000 }), /web gate refused/, ip);
  assert.throws(() => new WebGate({ ip: '127.0.0.1', port: 3000, upstreamPort: 3000, upstreamHost: '192.168.1.2', allowLoopbackForTests: true }), /upstream must be 127\.0\.0\.1/);
  assert.doesNotThrow(() => new WebGate({ ip: '192.168.50.10', port: 3000, upstreamPort: 3000 }));
});

test('pipes bytes untouched; close() cuts live connections and refuses new ones; open() accepts again', async () => {
  const upstreamSockets = new Set();
  const upstream = net.createServer((s) => {
    upstreamSockets.add(s);
    s.on('data', (d) => s.write(`echo:${d}`)); // the Host header arrives unchanged
    s.on('error', () => undefined);
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const port = await freePort();
  const gate = new WebGate({ ip: '127.0.0.1', port, upstreamPort: upstream.address().port, allowLoopbackForTests: true });
  try {
    await gate.open();
    assert.equal(gate.isOpen, true);
    const c = await connect(port);
    assert.equal(await roundTrip(c, 'GET /host HTTP/1.1\r\nHost: 192.168.50.10:3000\r\n\r\n'), 'echo:GET /host HTTP/1.1\r\nHost: 192.168.50.10:3000\r\n\r\n');

    const closed = once(c, 'close');
    const cut = await gate.close();
    assert.ok(cut >= 2, 'client + upstream sides destroyed');
    await closed; // the phone side is cut off at once
    assert.equal(gate.isOpen, false);
    await assert.rejects(connect(port), (e) => e.code === 'ECONNREFUSED');

    await gate.open();
    const c2 = await connect(port);
    assert.equal(await roundTrip(c2, 'again'), 'echo:again');
    c2.destroy();
  } finally {
    await gate.close();
    for (const s of upstreamSockets) s.destroy();
    await new Promise((r) => upstream.close(r));
  }
});

test('upstream down → the phone connection is closed (nothing hangs)', async () => {
  const port = await freePort();
  const deadUpstream = await freePort();
  const gate = new WebGate({ ip: '127.0.0.1', port, upstreamPort: deadUpstream, allowLoopbackForTests: true });
  await gate.open();
  try {
    const c = await connect(port);
    await once(c, 'close');
  } finally {
    await gate.close();
  }
});
