import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLanArgs } from '../options.mjs';

const base = ['--ip', '192.168.50.10', '--ssid', 'Home Net', '--data', 'synthetic'];

test('defaults: grace 15 s, poll 2000 ms, no adapter', () => {
  const r = parseLanArgs(base);
  assert.equal(r.ok, true);
  assert.deepEqual({ g: r.options.graceS, p: r.options.pollMs, a: r.options.adapter, s: r.options.ssid }, { g: 15, p: 2000, a: null, s: 'Home Net' });
});

test('--grace / --poll-ms / --adapter', () => {
  const r = parseLanArgs([...base, '--grace', '0', '--poll-ms', '500', '--adapter', 'Wi-Fi 2', '--prod']);
  assert.deepEqual({ g: r.options.graceS, p: r.options.pollMs, a: r.options.adapter, prod: r.options.prod }, { g: 0, p: 500, a: 'Wi-Fi 2', prod: true });
  assert.equal(parseLanArgs([...base, '--poll-ms', '499']).ok, false);
  assert.equal(parseLanArgs([...base, '--grace', '-1']).ok, false);
  assert.equal(parseLanArgs([...base, '--grace', '1.5']).ok, false);
  assert.equal(parseLanArgs([...base, '--grace', '301']).ok, false);
  assert.equal(parseLanArgs([...base, '--grace']).ok, false);
  assert.equal(parseLanArgs([...base, '--adapter', '--prod']).ok, false);
});

test('guards: private IP only, real data needs --real-approved, usage', () => {
  for (const ip of ['0.0.0.0', '127.0.0.1', '8.8.8.8', '100.64.0.1', '169.254.1.1', '192.168.1', '192.168.1.300']) assert.equal(parseLanArgs(['--ip', ip, '--ssid', 'x', '--data', 'synthetic']).ok, false, ip);
  assert.match(parseLanArgs(['--ip', '10.0.0.2', '--ssid', 'x', '--data', 'real']).error, /--real-approved/);
  assert.equal(parseLanArgs(['--ip', '10.0.0.2', '--ssid', 'x', '--data', 'real', '--real-approved']).ok, true);
  assert.match(parseLanArgs([]).error, /^usage/);
});
