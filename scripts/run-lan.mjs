#!/usr/bin/env node
/**
 * LAN TESTING MODE (prepared 2026-12-08 — use only after the owner approves enabling LAN):
 * phones on the same private Wi-Fi open http://<laptop-ip>:3000/play. Nothing else changes:
 *  - host + admin stay laptop-only (server: loopback TCP address; web: /host and /admin answer 404
 *    unless opened as localhost), host sign-in, origin checks, rate limits and approvals unchanged;
 *  - the laptop keeps using http://localhost:3000/host; the lobby QR shows the Wi-Fi address.
 *
 *   node scripts/run-lan.mjs <laptop-wifi-ip> <synthetic|real>
 *
 * Refuses anything but a private (10.x / 172.16–31.x / 192.168.x) address that belongs to this laptop.
 * Settings are for this run only (no .env change). Stop with Ctrl+C → back to localhost-only next run.
 */
import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';

const [ip, dataSet] = process.argv.slice(2);
const fail = (msg) => {
  console.error(`Refusing: ${msg}`);
  process.exit(2);
};
if (!ip || !['synthetic', 'real'].includes(dataSet ?? '')) fail('usage: node scripts/run-lan.mjs <laptop-wifi-ip> <synthetic|real>');
const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
const [a, b] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
const isPrivate = !!m && m.slice(1).every((x) => Number(x) <= 255) && (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168));
if (!isPrivate) fail(`${ip} is not a private Wi-Fi address`);
const mine = Object.values(networkInterfaces()).flat().some((n) => n && n.family === 'IPv4' && n.address === ip);
if (!mine) fail(`${ip} is not an address of this laptop`);
if (process.env.MONGODB_TEST_DB || process.env.VITEST) fail('not allowed inside automated tests');

const web = `http://${ip}:3000`;
const env = {
  ...process.env,
  DATA_SET: dataSet,
  NIGHT_MODE: 'laptop',
  SERVER_HOST: '0.0.0.0',
  WEB_ORIGINS: `http://localhost:3000,${web}`,
  PHONE_WEB_URL: web,
  BB_LAN_HOST: ip,
  // The web app must call the server on the SAME host the page came from (laptop → localhost,
  // phone → Wi-Fi address). This beats a fixed localhost URL in apps/web/.env.local for this run.
  NEXT_PUBLIC_SERVER_URL: 'auto',
};
console.log(`▶ LAN testing · DATA_SET=${dataSet} · phones: ${web}/play · laptop: http://localhost:3000/host`);

const run = (label, cmd) => {
  const child = spawn(cmd, { shell: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = (stream) => stream.on('data', (d) => process.stdout.write(String(d).replace(/^(?=.)/gm, `${label} │ `)));
  out(child.stdout);
  out(child.stderr);
  return child;
};
const build = spawn('pnpm build:shared', { shell: true, env, stdio: 'inherit' });
build.on('exit', (code) => {
  if (code !== 0) process.exit(code ?? 1);
  const children = [
    run('shared', 'pnpm --filter @board-batikh/shared dev'),
    run('server', 'pnpm --filter @board-batikh/server dev'),
    run('web   ', 'pnpm --filter @board-batikh/web exec next dev --hostname 0.0.0.0 --port 3000'),
  ];
  for (const c of children) c.on('exit', (code) => {
    for (const o of children) if (o !== c && o.exitCode === null) o.kill();
    process.exit(code ?? 0);
  });
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => undefined);
