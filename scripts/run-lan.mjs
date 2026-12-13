#!/usr/bin/env node
/**
 * LAN MODE — only on a network the OWNER explicitly approved (hardened 2026-12-09 after the laptop
 * moved to an office Wi-Fi while LAN mode was still running; gates + reconnection grace 2026-12-13).
 *
 *   node scripts/run-lan.mjs --ip <laptop-wifi-ip> --ssid "<approved Wi-Fi name>" --data <synthetic|real>
 *        [--real-approved] [--prod] [--adapter "<Wi-Fi adapter>"] [--grace <s>] [--poll-ms <ms>] [--print-plan]
 *
 * Modes:
 *  - default (pnpm dev:lan): development servers (watch + on-demand compile) — for testing.
 *  - --prod (pnpm start:lan): PRODUCTION — game night. Builds shared + server, and the web app into its own
 *    folder apps/web/.next-lan with NEXT_PUBLIC_SERVER_URL=auto, then runs the built server and `next start`.
 *  - --print-plan: print the mode, bindings and commands, then exit (no network check, nothing started).
 *
 * Bindings (2026-12-13): NOTHING listens on 0.0.0.0. The web app listens on 127.0.0.1:3000 and the game
 * server on 127.0.0.1:4000. Phones get in only through two GATES bound to the approved private IP:
 *  - web gate   <ip>:3000 — in this process, raw TCP pipe to 127.0.0.1:3000 (scripts/lan/web-gate.mjs);
 *  - server gate <ip>:4000 — inside the game server process (apps/server/src/modules/lan), so the server
 *    still sees each phone's real address (laptop-only checks stay intact). Controlled over Node IPC.
 *
 * Fails closed:
 *  - refuses to start unless the exact approved SSID is connected (on --adapter, or on exactly one
 *    wireless adapter) and the laptop has exactly the approved private address (on that adapter where
 *    determinable) — a Windows "Private" label is NOT trust; real data needs --real-approved;
 *  - a guard checks every --poll-ms (default 2000). On ANY uncertainty it closes both gates at once
 *    (phones cut off, the running game paused, the laptop keeps working on localhost) and waits up to
 *    --grace seconds (default 15) for the SAME network + address + adapter (2 good checks in a row),
 *    then reopens. Otherwise — or with --grace 0, or if a gate fails — it stops everything (exit 3).
 *  - dev mode: the watch-mode server cannot carry the control channel, so dev mode always uses grace 0.
 * Host + admin stay laptop-only (server loopback check + /host, /admin 404 off-localhost).
 * Firewall: scripts/lan-firewall.ps1 (add scoped to this address + its own subnet; remove after).
 */
import { execFileSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LanGuard, withTimeout } from './lan/guard.mjs';
import { parseLanArgs } from './lan/options.mjs';
import { systemProbe } from './lan/probe.mjs';
import { WebGate } from './lan/web-gate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (msg, code = 2) => {
  console.error(`Refusing / stopping LAN mode: ${msg}`);
  process.exit(code);
};

const parsed = parseLanArgs(process.argv.slice(2));
if (!parsed.ok) fail(parsed.error);
const { ip, ssid, dataSet, adapter, prod, printPlan, pollMs } = parsed.options;
if (process.env.MONGODB_TEST_DB || process.env.VITEST) fail('not allowed inside automated tests');
// dev mode: `nest start --watch` cannot pass the IPC channel on to the server → no controllable server gate → no grace
const graceS = prod ? parsed.options.graceS : 0;

const WEB_PORT = 3000;
const SERVER_PORT = 4000;
const web = `http://${ip}:${WEB_PORT}`;
const LAN_DIST = '.next-lan'; // apps/web/.next-lan — production LAN build only (git-ignored by .next-*/)
const env = {
  ...process.env,
  DATA_SET: dataSet,
  NIGHT_MODE: 'laptop',
  SERVER_HOST: '127.0.0.1',
  SERVER_PORT: String(SERVER_PORT),
  BB_LAN_GATE_IP: ip,
  WEB_ORIGINS: `http://localhost:${WEB_PORT},${web}`,
  PHONE_WEB_URL: web,
  BB_LAN_HOST: ip,
  // same host as the page (laptop → localhost, phone → Wi-Fi address); beats a fixed URL in .env.local
  NEXT_PUBLIC_SERVER_URL: 'auto',
  ...(prod ? { BB_DIST_DIR: LAN_DIST } : {}),
};
const restartCmd = `pnpm ${prod ? 'start:lan' : 'dev:lan'} --ip ${ip} --ssid "${ssid}"${adapter ? ` --adapter "${adapter}"` : ''} --data ${dataSet}${dataSet === 'real' ? ' --real-approved' : ''}`;
const plan = prod
  ? {
      build: 'pnpm --filter @board-batikh/shared build && pnpm --filter @board-batikh/server build && pnpm --filter @board-batikh/web build',
      start: [
        ['server', `node dist/main.js   (cwd apps/server, IPC gate control)`],
        ['web   ', `pnpm --filter @board-batikh/web exec next start --hostname 127.0.0.1 --port ${WEB_PORT}`],
      ],
    }
  : {
      build: 'pnpm build:shared',
      start: [
        ['shared', 'pnpm --filter @board-batikh/shared dev'],
        ['server', 'pnpm --filter @board-batikh/server dev'],
        ['web   ', `pnpm --filter @board-batikh/web exec next dev --hostname 127.0.0.1 --port ${WEB_PORT}`],
      ],
    };

if (printPlan) {
  console.log(
    JSON.stringify(
      {
        mode: prod ? 'production' : 'development',
        dataSet,
        phones: `${web}/play`,
        laptop: `http://localhost:${WEB_PORT}/host`,
        bindings: {
          web: `127.0.0.1:${WEB_PORT}`,
          webGate: `${ip}:${WEB_PORT} → 127.0.0.1:${WEB_PORT} (launcher, raw TCP)`,
          server: `127.0.0.1:${SERVER_PORT}`,
          serverGate: `${ip}:${SERVER_PORT} (inside the server process, real phone addresses)`,
          anyAddress0000: 'none',
        },
        guard: { adapter: adapter ?? 'auto (the single adapter on the approved Wi-Fi)', pollMs, graceSeconds: graceS, ...(prod ? {} : { note: 'dev mode always uses grace 0 (no server gate control channel)' }) },
        distDir: prod ? `apps/web/${LAN_DIST}` : 'apps/web/.next (dev)',
        env: { SERVER_HOST: env.SERVER_HOST, BB_LAN_GATE_IP: env.BB_LAN_GATE_IP, WEB_ORIGINS: env.WEB_ORIGINS, PHONE_WEB_URL: env.PHONE_WEB_URL, NEXT_PUBLIC_SERVER_URL: env.NEXT_PUBLIC_SERVER_URL, BB_DIST_DIR: env.BB_DIST_DIR ?? null },
        build: plan.build,
        start: plan.start.map(([l, c]) => `${l.trim()}: ${c}`),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

// ─────────────────────────────────────────────── network verification (read-only)
let pinnedAdapter = null; // fixed at start: the guard never accepts another adapter later
const probe = systemProbe(() => ({ ssid, ip, adapter, pinnedAdapter }));
const check = async () => {
  try {
    return await withTimeout(probe(), 8000, 'network check');
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
};

const first = await check();
if (!first.ok) fail(first.reason);
pinnedAdapter = first.adapter;
console.log(`▶ LAN ${prod ? 'PRODUCTION' : 'testing (dev)'} on approved Wi-Fi "${ssid}" (adapter "${pinnedAdapter}") · DATA_SET=${dataSet} · phones: ${web}/play · laptop: http://localhost:${WEB_PORT}/host · grace ${graceS} s`);

// ─────────────────────────────────────────────── children + shutdown
const children = [];
let webGate = null;
let stopping = false;
const stopAll = (why, code) => {
  if (stopping) return;
  stopping = true;
  // phones first: drop the web gate synchronously (the server gate dies with its process)
  if (webGate) void webGate.close();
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
  if (code === 3) console.error(`  To start again once the laptop is back on "${ssid}" with ${ip}: ${restartCmd}`);
  process.exit(code);
};
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stopAll('stopped by you', 0));
process.on('uncaughtException', (error) => stopAll(`launcher error (${error instanceof Error ? error.message : String(error)})`, 1));
process.on('unhandledRejection', (error) => stopAll(`launcher error (${error instanceof Error ? error.message : String(error)})`, 1));

const label = (child, name) => {
  const out = (stream) => stream?.on('data', (d) => process.stdout.write(String(d).replace(/^(?=.)/gm, `${name} │ `)));
  out(child.stdout);
  out(child.stderr);
  children.push(child);
  child.on('exit', (code) => stopAll(`${name.trim()} exited (${code})`, code ?? 1));
  return child;
};
const runShell = (name, cmd) => label(spawn(cmd, { shell: true, env, stdio: ['ignore', 'pipe', 'pipe'] }), name);

/** The game server with an IPC channel (production) + its gate controller. */
function startControlledServer() {
  const child = label(spawn(process.execPath, ['dist/main.js'], { cwd: join(ROOT, 'apps', 'server'), env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true }), 'server');
  const ctl = { ready: false, wantOpen: true };
  const request = (action) =>
    new Promise((resolve, reject) => {
      const expected = action === 'close' ? 'closed' : 'open';
      const timer = setTimeout(() => {
        child.off('message', onMessage);
        reject(new Error(`server gate did not confirm "${action}" within 3 s`));
      }, 3000);
      const onMessage = (m) => {
        if (!m || m.type !== 'lan-gate') return;
        if (m.state === expected || (m.state === 'error' && m.action === action)) {
          clearTimeout(timer);
          child.off('message', onMessage);
          if (m.state === 'error') reject(new Error(`server gate ${action} failed: ${m.message}`));
          else resolve(m);
        }
      };
      child.on('message', onMessage);
      try {
        child.send({ type: 'lan-gate', action });
      } catch (error) {
        clearTimeout(timer);
        child.off('message', onMessage);
        reject(error);
      }
    });
  child.on('message', (m) => {
    if (!m || m.type !== 'lan-gate' || m.state !== 'ready') return;
    ctl.ready = true;
    void (async () => {
      // the server came up: open its gate only after a fresh verification while the guard is OPEN
      await guard.tick();
      if (guard.state !== 'open' || !ctl.wantOpen) return;
      try {
        await request('open');
        console.log(`▶ server gate open on ${ip}:${SERVER_PORT}`);
      } catch (error) {
        stopAll(error instanceof Error ? error.message : String(error), 3);
      }
    })();
  });
  return {
    async close() {
      ctl.wantOpen = false;
      if (!ctl.ready) return; // still starting: its gate waits closed until told to open
      const ack = await request('close');
      if (ack.pause === 'paused') console.log('  game paused (stays paused until someone taps Resume)');
    },
    async open() {
      ctl.wantOpen = true;
      if (!ctl.ready) return; // opened by the "ready" handler after a fresh check
      await request('open');
    },
  };
}

let serverGate = null;
const guard = new LanGuard({
  probe: check,
  now: Date.now,
  graceMs: graceS * 1000,
  probeTimeoutMs: 8000,
  ssid,
  ip,
  log: (line) => console.log(line),
  restartHint: `To start again: ${restartCmd}`,
  shutdown: (code, message) => stopAll(message, code),
  gates: {
    // Both gates are told to close in the same tick, before anything else happens.
    async close() {
      const results = await Promise.allSettled([webGate ? webGate.close() : Promise.resolve(0), serverGate ? serverGate.close() : Promise.resolve()]);
      const failed = results.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
    },
    async open() {
      if (webGate) await webGate.open();
      if (serverGate) await serverGate.open();
    },
  },
});

if (prod) console.log('▶ building shared + server + web (LAN production build, about 1–3 minutes)…');
const build = spawn(plan.build, { shell: true, env, stdio: 'inherit' });
build.on('exit', async (code) => {
  if (code !== 0) process.exit(code ?? 1);
  // the build takes a while: check the network again before anything starts listening
  const again = await check();
  if (!again.ok) fail(again.reason);
  if (prod) {
    serverGate = startControlledServer();
    runShell('web   ', plan.start[1][1]);
  } else {
    for (const [name, cmd] of plan.start) runShell(name, cmd); // dev server opens its own gate (standalone, grace 0)
  }
  webGate = new WebGate({ ip, port: WEB_PORT, upstreamPort: WEB_PORT, log: (line) => console.error(line) });
  try {
    await webGate.open();
  } catch (error) {
    stopAll(`web gate could not listen on ${ip}:${WEB_PORT} (${error instanceof Error ? error.message : String(error)})`, 3);
  }
  console.log(`▶ web gate open on ${ip}:${WEB_PORT} → 127.0.0.1:${WEB_PORT}`);
  setInterval(() => void guard.tick(), pollMs);
});
