// LAN guard state machine — fake probe / clock / gates (no network).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LanGuard } from '../guard.mjs';

const GOOD = { ok: true, adapter: 'Wi-Fi' };
const bad = (reason) => ({ ok: false, reason });

function harness({ graceMs = 15000, results = [], closeFails = false, openFails = false } = {}) {
  let now = 0;
  const events = [];
  const queue = [...results];
  const guard = new LanGuard({
    probe: async () => {
      const next = queue.shift() ?? GOOD;
      if (next instanceof Error) throw next;
      if (next === 'hang') return new Promise(() => undefined);
      return next;
    },
    now: () => now,
    graceMs,
    probeTimeoutMs: 50,
    ssid: 'HomeNet',
    ip: '192.168.50.10',
    log: (line) => events.push(`log:${line}`),
    shutdown: (code, msg) => events.push(`shutdown:${code}:${msg}`),
    gates: {
      close: async () => {
        events.push('close');
        if (closeFails) throw new Error('boom');
      },
      open: async () => {
        events.push('open');
        if (openFails) throw new Error('bind failed');
      },
    },
  });
  return { guard, events, advance: (ms) => (now += ms), push: (...r) => queue.push(...r) };
}
const kinds = (events) => events.map((e) => e.split(':')[0]);

test('OPEN stays open while probes are good', async () => {
  const h = harness({ results: [GOOD, GOOD] });
  assert.equal(await h.guard.tick(), 'open');
  assert.equal(await h.guard.tick(), 'open');
  assert.deepEqual(h.events, []);
});

test('any uncertainty → gates closed FIRST, then SUSPENDED with a deadline and a clear log', async () => {
  const h = harness({ results: [bad('the Wi-Fi is now "Other"')] });
  assert.equal(await h.guard.tick(), 'suspended');
  assert.deepEqual(kinds(h.events), ['close', 'log']);
  assert.match(h.events[1], /phones cut off; laptop still works; waiting up to 15 s for "HomeNet"/);
  assert.equal(h.guard.deadline, 15000);
});

test('reopen only after 2 consecutive verified probes', async () => {
  const h = harness({ results: [bad('x'), GOOD, bad('flap'), GOOD, GOOD] });
  await h.guard.tick(); // → suspended
  h.advance(2000);
  assert.equal(await h.guard.tick(), 'suspended'); // 1 good
  h.advance(2000);
  assert.equal(await h.guard.tick(), 'suspended'); // bad → streak reset
  h.advance(2000);
  assert.equal(await h.guard.tick(), 'suspended'); // 1 good
  assert.ok(!h.events.includes('open'));
  h.advance(2000);
  assert.equal(await h.guard.tick(), 'open'); // 2 good
  assert.deepEqual(kinds(h.events), ['close', 'log', 'open', 'log']);
  assert.match(h.events.at(-1), /stays PAUSED until someone taps Resume/);
});

test('a different SSID during the grace keeps the gates closed, then shuts down at the deadline', async () => {
  const other = bad('the Wi-Fi is now "Other", not the approved "HomeNet"');
  const h = harness({ results: [other, other, other, other, other, other, other, other, other] });
  await h.guard.tick();
  for (let i = 0; i < 7; i++) {
    h.advance(2000);
    assert.equal(await h.guard.tick(), 'suspended');
  }
  h.advance(2000); // 16 s
  assert.equal(await h.guard.tick(), 'stopped');
  assert.ok(!h.events.includes('open'));
  assert.match(h.events.at(-1), /^shutdown:3:"HomeNet" \(192\.168\.50\.10\) did not come back within 15 s/);
});

test('the approved IP changed (same SSID) → never reopens → shutdown at the deadline', async () => {
  const ipGone = bad('the laptop no longer has the approved address 192.168.50.10');
  const h = harness({ results: Array(20).fill(ipGone) });
  await h.guard.tick();
  h.advance(15000);
  assert.equal(await h.guard.tick(), 'stopped');
  assert.ok(!h.events.includes('open'));
});

test('the deadline is strict: good probes after it do not reopen', async () => {
  const h = harness({ results: [bad('x'), GOOD, GOOD] });
  await h.guard.tick();
  h.advance(14000);
  await h.guard.tick(); // 1 good
  h.advance(1000); // = deadline
  assert.equal(await h.guard.tick(), 'stopped');
  assert.ok(!h.events.includes('open'));
});

test('probe throws or hangs → treated as uncertain (gates closed)', async () => {
  const h = harness({ results: [new Error('netsh exploded')] });
  assert.equal(await h.guard.tick(), 'suspended');
  assert.match(h.events[1], /network check failed \(netsh exploded\)/);
  const h2 = harness({ results: ['hang'] });
  assert.equal(await h2.guard.tick(), 'suspended');
  assert.match(h2.events[1], /timed out/);
});

test('grace 0 → immediate full shutdown (old behaviour), no gate dance', async () => {
  const h = harness({ graceMs: 0, results: [bad('adapter disconnected')] });
  assert.equal(await h.guard.tick(), 'stopped');
  assert.deepEqual(kinds(h.events), ['shutdown']);
  assert.match(h.events[0], /^shutdown:3:adapter disconnected/);
});

test('a gate failing to close → immediate full shutdown', async () => {
  const h = harness({ closeFails: true, results: [bad('x')] });
  assert.equal(await h.guard.tick(), 'stopped');
  assert.match(h.events.at(-1), /^shutdown:3:a LAN gate did not close \(boom\)/);
});

test('a gate failing to reopen → full shutdown', async () => {
  const h = harness({ openFails: true, results: [bad('x'), GOOD, GOOD] });
  await h.guard.tick();
  await h.guard.tick();
  assert.equal(await h.guard.tick(), 'stopped');
  assert.match(h.events.at(-1), /^shutdown:3:a LAN gate did not reopen \(bind failed\)/);
});

test('ticks never overlap; nothing happens after stop', async () => {
  const h = harness({ graceMs: 0, results: ['hang'] });
  const first = h.guard.tick();
  assert.equal(await h.guard.tick(), 'open'); // busy → no-op
  assert.equal(await first, 'stopped');
  assert.equal(await h.guard.tick(), 'stopped');
  assert.equal(h.events.filter((e) => e.startsWith('shutdown')).length, 1);
});
