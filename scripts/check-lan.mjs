#!/usr/bin/env node
/**
 * READ-ONLY LAN diagnostic (P2-9 / game-night checklist):
 *
 *   node scripts/check-lan.mjs [--ip <laptop-wifi-ip>] [--ssid "<approved Wi-Fi name>"] [--adapter "<Wi-Fi adapter>"] [--strict]
 *
 * It only READS: `netsh wlan show interfaces`, os.networkInterfaces(), `netstat -ano`, `sc query/qc MongoDB`,
 * the firewall rule via Get-NetFirewallRule (read-only cmdlets), file timestamps and `git log -1`. It opens
 * one TCP connection to 127.0.0.1:27017 and closes it at once (no database query). It never changes the
 * firewall or network, never starts a server, never binds a port and needs no internet.
 * Exit code 0 (diagnostic) unless the script itself fails; --strict → 1 when any item is FAIL.
 */
import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import net from 'node:net';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULE_NAME, adaptersSection, buildSection, cannotProveSection, firewallSection, formatReport, hasFail, internetSection, mongoSection, parseFirewallJson, parseNetstatListening, parseScQc, parseScQuery, portsSection, startSection, wifiSection } from './lan/check.mjs';
import { parseWlanInterfaces } from './lan/netsh.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : undefined;
};
const ip = arg('--ip');
const ssid = arg('--ssid');
const adapter = arg('--adapter');
const strict = process.argv.includes('--strict');

const run = (file, args, timeout = 10000) =>
  new Promise((resolve) => execFile(file, args, { encoding: 'utf8', windowsHide: true, timeout, cwd: ROOT }, (error, stdout) => resolve({ ok: !error, text: String(stdout ?? '') })));

const tcpProbe = (host, port, timeoutMs = 1500) =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => done({ ok: false, reason: 'timed out' }));
    socket.once('connect', () => done({ ok: true }));
    socket.once('error', (e) => done({ ok: false, reason: e.code ?? e.message }));
  });

const FIREWALL_PS = `
$ErrorActionPreference = 'SilentlyContinue'
$rules = @(Get-NetFirewallRule -DisplayName '${RULE_NAME}')
$out = @($rules | ForEach-Object {
  $a = $_ | Get-NetFirewallAddressFilter; $p = $_ | Get-NetFirewallPortFilter
  $i = $_ | Get-NetFirewallInterfaceFilter; $app = $_ | Get-NetFirewallApplicationFilter
  [pscustomobject]@{ Enabled = [string]$_.Enabled; Direction = [string]$_.Direction; Action = [string]$_.Action; Profile = [string]$_.Profile;
    LocalAddress = @($a.LocalAddress); RemoteAddress = @($a.RemoteAddress); Protocol = [string]$p.Protocol; LocalPort = @($p.LocalPort);
    InterfaceAlias = @($i.InterfaceAlias); Program = [string]$app.Program }
})
ConvertTo-Json -InputObject $out -Depth 4 -Compress
`;

const fileInfo = (path) => {
  try {
    return { mtimeMs: statSync(path).mtimeMs };
  } catch {
    return null;
  }
};

const [wlan, netstat, scQuery, scQc, firewall, git, tcp] = await Promise.all([
  run('netsh', ['wlan', 'show', 'interfaces']),
  run('netstat', ['-ano']),
  run('sc.exe', ['query', 'MongoDB']),
  run('sc.exe', ['qc', 'MongoDB']),
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', FIREWALL_PS], 20000),
  run('git', ['log', '-1', '--format=%ct']),
  tcpProbe('127.0.0.1', 27017),
]);

const nets = networkInterfaces();
const wifi = wifiSection(parseWlanInterfaces(wlan.text), { ssid, adapter });
const wifiAdapter = adapter ?? wifi.selected ?? null;
const listeners = parseNetstatListening(netstat.text);
const sections = [
  wifi,
  adaptersSection(nets, { ip, adapterName: wifiAdapter }),
  portsSection(listeners, { ip }),
  mongoSection({ tcp, service: parseScQuery(scQuery.text), config: parseScQc(scQc.text) }),
  firewallSection(parseFirewallJson(firewall.text), { ip, adapterName: wifiAdapter, nets }),
  buildSection({ webBuild: fileInfo(join(ROOT, 'apps', 'web', '.next-lan', 'BUILD_ID')), serverBuild: fileInfo(join(ROOT, 'apps', 'server', 'dist', 'main.js')), commitTime: Number(git.text.trim()) || null }),
  startSection({ ip, ssid, adapter: adapter ?? null }),
  internetSection(),
  cannotProveSection(),
];
console.log(formatReport(sections));
process.exitCode = strict && hasFail(sections) ? 1 : 0;
