#!/usr/bin/env node
/**
 * LAN TESTING MODE — only on a network the OWNER explicitly approved (hardened 2026-12-09 after the
 * laptop moved to an office Wi-Fi while LAN mode was still running).
 *
 *   node scripts/run-lan.mjs --ip <laptop-wifi-ip> --ssid "<approved Wi-Fi name>" --data <synthetic|real> [--real-approved] [--prod]
 *
 * Modes:
 *  - default (pnpm dev:lan): development servers (watch + on-demand compile) — for testing.
 *  - --prod (pnpm start:lan): PRODUCTION — game night. Builds shared + server, and the web app into its own
 *    folder apps/web/.next-lan with NEXT_PUBLIC_SERVER_URL=auto (a normal `pnpm build` bakes the
 *    localhost address from apps/web/.env.local, which phones cannot use), then runs the built server
 *    (node dist/main.js) and `next start`. The normal localhost build (.next) is left untouched.
 *  - --print-plan: print the mode, addresses and commands, then exit (no network check, nothing started).
 *
 * Fails closed:
 *  - refuses unless the Wi-Fi it is connected to RIGHT NOW has exactly the approved name (SSID) and
 *    the laptop has exactly the approved private address — a Windows "Private" label is NOT trust;
 *  - refuses real data unless --real-approved is given (the owner's explicit authorisation that day);
 *  - a watchdog re-checks every 5 s and STOPS everything (web + server) the moment the Wi-Fi name or
 *    address changes, the adapter disconnects, or the check itself fails.
 * Host + admin stay laptop-only (server loopback check + /host, /admin 404 off-localhost).
 * Firewall: scripts/lan-firewall.ps1 (add scoped to this address + its own subnet; remove after).
 * Stop: Ctrl+C in this window (or the watchdog). Cleanup: run `lan-firewall.ps1 -Remove` as admin.
 */
import { execFileSync, spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const ip = arg('--ip');
const ssid = arg('--ssid');
const dataSet = arg('--data');
const realApproved = process.argv.includes('--real-approved');
const prod = process.argv.includes('--prod');
const printPlan = process.argv.includes('--print-plan');
const fail = (msg, code = 2) => {
  console.error(`Refusing / stopping LAN mode: ${msg}`);
  process.exit(code);
};

if (!ip || !ssid || !['synthetic', 'real'].includes(dataSet ?? '')) fail('usage: node scripts/run-lan.mjs --ip <laptop-wifi-ip> --ssid "<approved Wi-Fi name>" --data <synthetic|real> [--real-approved] [--prod]');
if (dataSet === 'real' && !realApproved) fail('real data over LAN needs --real-approved (only after the owner authorises it for this network)');
const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
const [a, b] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
const isPrivate = !!m && m.slice(1).every((x) => Number(x) <= 255) && (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168));
if (!isPrivate) fail(`${ip} is not a private address`);
if (process.env.MONGODB_TEST_DB || process.env.VITEST) fail('not allowed inside automated tests');

const web = `http://${ip}:3000`;
const LAN_DIST = '.next-lan'; // apps/web/.next-lan — production LAN build only (git-ignored by .next-*/)
const env = {
  ...process.env,
  DATA_SET: dataSet,
  NIGHT_MODE: 'laptop',
  SERVER_HOST: '0.0.0.0',
  WEB_ORIGINS: `http://localhost:3000,${web}`,
  PHONE_WEB_URL: web,
  BB_LAN_HOST: ip,
  // same host as the page (laptop → localhost, phone → Wi-Fi address); beats a fixed URL in .env.local
  // (process variables win over .env files, also when `next build` inlines NEXT_PUBLIC_* values)
  NEXT_PUBLIC_SERVER_URL: 'auto',
  ...(prod ? { BB_DIST_DIR: LAN_DIST } : {}),
};
const plan = prod
  ? {
      build: 'pnpm --filter @board-batikh/shared build && pnpm --filter @board-batikh/server build && pnpm --filter @board-batikh/web build',
      start: [
        ['server', 'pnpm --filter @board-batikh/server start'],
        ['web   ', 'pnpm --filter @board-batikh/web exec next start --hostname 0.0.0.0 --port 3000'],
      ],
    }
  : {
      build: 'pnpm build:shared',
      start: [
        ['shared', 'pnpm --filter @board-batikh/shared dev'],
        ['server', 'pnpm --filter @board-batikh/server dev'],
        ['web   ', 'pnpm --filter @board-batikh/web exec next dev --hostname 0.0.0.0 --port 3000'],
      ],
    };
if (printPlan) {
  console.log(JSON.stringify({ mode: prod ? 'production' : 'development', dataSet, phones: `${web}/play`, laptop: 'http://localhost:3000/host', distDir: prod ? `apps/web/${LAN_DIST}` : 'apps/web/.next (dev)', env: { SERVER_HOST: env.SERVER_HOST, WEB_ORIGINS: env.WEB_ORIGINS, PHONE_WEB_URL: env.PHONE_WEB_URL, NEXT_PUBLIC_SERVER_URL: env.NEXT_PUBLIC_SERVER_URL, BB_DIST_DIR: env.BB_DIST_DIR ?? null }, build: plan.build, start: plan.start.map(([l, c]) => `${l.trim()}: ${c}`) }, null, 2));
  process.exit(0);
}

/** The Wi-Fi the laptop is connected to now (Windows netsh), or null. */
export function currentSsid() {
  try {
    const out = execFileSync('netsh', ['wlan', 'show', 'interfaces'], { encoding: 'utf8', windowsHide: true });
    const connected = /^\s*State\s*:\s*connected\s*$/im.test(out);
    const name = /^\s*SSID\s*:\s*(.+?)\s*$/im.exec(out)?.[1];
    return connected && name ? name : null;
  } catch {
    return null;
  }
}
const hasIp = () => Object.values(networkInterfaces()).flat().some((n) => n && n.family === 'IPv4' && n.address === ip);
const problem = () => {
  const now = currentSsid();
  if (now !== ssid) return `the Wi-Fi is now ${now ? `"${now}"` : 'not connected'}, not the approved "${ssid}"`;
  if (!hasIp()) return `the laptop no longer has the approved address ${ip}`;
  return null;
};
const first = problem();
if (first) fail(first);

console.log(`▶ LAN ${prod ? 'PRODUCTION' : 'testing (dev)'} on approved Wi-Fi "${ssid}" · DATA_SET=${dataSet} · phones: ${web}/play · laptop: http://localhost:3000/host`);

const children = [];
const stopAll = (why, code) => {
  console.error(`■ LAN mode stopped: ${why}`);
  for (const c of children) {
    if (c.exitCode === null && c.pid) {
      try {
        execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } catch {
        /* already gone */
      }
    }
  }
  process.exit(code);
};
const run = (label, cmd) => {
  const child = spawn(cmd, { shell: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = (stream) => stream.on('data', (d) => process.stdout.write(String(d).replace(/^(?=.)/gm, `${label} │ `)));
  out(child.stdout);
  out(child.stderr);
  children.push(child);
  child.on('exit', (code) => stopAll(`${label.trim()} exited (${code})`, code ?? 1));
  return child;
};
if (prod) console.log('▶ building shared + server + web (LAN production build, about 1–3 minutes)…');
const build = spawn(plan.build, { shell: true, env, stdio: 'inherit' });
build.on('exit', (code) => {
  if (code !== 0) process.exit(code ?? 1);
  // the build takes a while: check the network again before anything starts listening
  const again = problem();
  if (again) fail(again);
  for (const [label, cmd] of plan.start) run(label, cmd);
  // Watchdog: fail closed on any network change.
  setInterval(() => {
    const p = problem();
    if (p) stopAll(p, 3);
  }, 5000);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stopAll('stopped by you', 0));
