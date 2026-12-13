/**
 * Pure parsing + evaluation for the read-only `check:lan` diagnostic (scripts/check-lan.mjs).
 * Inputs are plain text / objects gathered elsewhere; nothing here touches the system.
 */
import { VIRTUAL_ADAPTER, ipOnAdapter, ipv4List } from './net.mjs';
import { selectAdapter } from './netsh.mjs';

export const RULE_NAME = 'Board Batikh LAN test';
export const PORTS = { web: 3000, server: 4000, mongo: 27017 };

// ─────────────────────────────────────────────── parsers

/**
 * `netstat -ano` → listening TCP sockets [{ address, port, pid }]. A socket counts as listening when its
 * foreign address is 0.0.0.0:0 / [::]:0 — language-independent (the "LISTENING" word is localised).
 */
export function parseNetstatListening(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*TCP\s+(\S+)\s+(\S+)\s+\S*\s*(\d+)\s*$/i.exec(line);
    if (!m) continue;
    const [, local, foreign, pid] = m;
    if (foreign !== '0.0.0.0:0' && foreign !== '[::]:0' && foreign !== '*:*') continue;
    const i = local.lastIndexOf(':');
    if (i < 0) continue;
    const address = local.slice(0, i).replace(/^\[|\]$/g, '').replace(/%\d+$/, '');
    const port = Number(local.slice(i + 1));
    if (!Number.isInteger(port)) continue;
    out.push({ address, port, pid: Number(pid) });
  }
  return out;
}

const ANY = new Set(['0.0.0.0', '::']);
const LOOP = (a) => a === '::1' || a.startsWith('127.');

/** → { listening, any, loopbackOnly, addresses[], pids[] } for one port. */
export function portStatus(listeners, port) {
  const mine = listeners.filter((l) => l.port === port);
  const addresses = [...new Set(mine.map((l) => l.address))];
  return {
    listening: mine.length > 0,
    any: addresses.some((a) => ANY.has(a)),
    loopbackOnly: addresses.length > 0 && addresses.every(LOOP),
    addresses,
    pids: [...new Set(mine.map((l) => l.pid))],
  };
}

/** `sc query <svc>` → { found, state } (state like RUNNING / STOPPED). */
export function parseScQuery(text) {
  const t = String(text ?? '');
  if (/FAILED\s+1060|does not exist/i.test(t)) return { found: false, state: null };
  const m = /STATE\s*:\s*\d+\s+(\w+)/i.exec(t);
  return { found: !!m, state: m ? m[1].toUpperCase() : null };
}

/** `sc qc <svc>` → { found, startType } (AUTO_START, DEMAND_START, DISABLED; "(DELAYED)" kept). */
export function parseScQc(text) {
  const t = String(text ?? '');
  if (/FAILED\s+1060|does not exist/i.test(t)) return { found: false, startType: null };
  const m = /START_TYPE\s*:\s*\d+\s+([A-Z_]+)(\s*\(DELAYED\))?/i.exec(t);
  return { found: !!m, startType: m ? `${m[1].toUpperCase()}${m[2] ? ' (DELAYED)' : ''}` : null };
}

/** JSON from the read-only PowerShell firewall query → [{ enabled, direction, action, profile, localAddress[], remoteAddress[], protocol, localPort[], interfaceAlias[], program }] */
export function parseFirewallJson(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const list = Array.isArray(data) ? data : [data];
  const arr = (v) => (v === null || v === undefined ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);
  return list.map((r) => ({
    enabled: String(r.Enabled) === 'True' || r.Enabled === true || String(r.Enabled) === '1',
    direction: String(r.Direction ?? ''),
    action: String(r.Action ?? ''),
    profile: String(r.Profile ?? ''),
    localAddress: arr(r.LocalAddress),
    remoteAddress: arr(r.RemoteAddress),
    protocol: String(r.Protocol ?? ''),
    localPort: arr(r.LocalPort),
    interfaceAlias: arr(r.InterfaceAlias),
    program: String(r.Program ?? ''),
  }));
}

// ─────────────────────────────────────────────── evaluation

const item = (status, text) => ({ status, text });

export function wifiSection(parsedWlan, { ssid, adapter }) {
  const items = [];
  if (parsedWlan.status !== 'ok') {
    const why = { 'no-service': 'the Windows wireless service (WLAN AutoConfig) is not running', 'no-interfaces': 'no wireless adapter found', unrecognised: 'Wi-Fi status not readable (unrecognised netsh output — another Windows display language?)' };
    items.push(item('FAIL', why[parsedWlan.status] ?? 'Wi-Fi status not readable'));
    return { title: 'Wi-Fi (per wireless adapter)', items, selected: null };
  }
  for (const i of parsedWlan.interfaces) items.push(item(i.connected ? 'OK' : 'WARN', `adapter "${i.name}": ${i.state ?? 'unknown state'}${i.connected ? ` · SSID ${i.ssid ? `"${i.ssid}"` : '(hidden/blank)'}` : ''}`));
  if (parsedWlan.interfaces.filter((i) => i.connected).length > 1) items.push(item('WARN', 'more than one wireless adapter is connected — start LAN mode with --adapter "<name>"'));
  let selected = null;
  if (ssid) {
    const r = selectAdapter(parsedWlan, { ssid, adapter });
    if (r.ok) {
      selected = r.adapter.name;
      items.push(item('OK', `the approved Wi-Fi "${ssid}" is connected on adapter "${r.adapter.name}"`));
    } else items.push(item('FAIL', r.reason));
  } else {
    items.push(item('INFO', 'pass --ssid "<approved name>" to compare with the approved Wi-Fi'));
  }
  return { title: 'Wi-Fi (per wireless adapter)', items, selected };
}

export function adaptersSection(nets, { ip, adapterName }) {
  const items = [];
  const list = ipv4List(nets).filter((n) => !n.internal);
  if (list.length === 0) items.push(item('FAIL', 'no IPv4 address on any adapter'));
  for (const n of list) {
    const label = { private: 'private', 'link-local': 'LINK-LOCAL (169.254 — no address from the router)', cgnat: 'CGNAT (100.64/10 — usually a VPN or mobile carrier)', public: 'PUBLIC', loopback: 'loopback', invalid: 'invalid' }[n.kind];
    const status = n.kind === 'private' ? 'OK' : 'WARN';
    const virtual = VIRTUAL_ADAPTER.test(n.adapter) || n.kind === 'cgnat' ? ' · looks like a VPN/virtual adapter — if phones cannot connect on game night, the owner may disconnect the VPN' : '';
    items.push(item(virtual ? 'WARN' : status, `"${n.adapter}": ${n.address} (${label})${virtual}`));
  }
  const privates = list.filter((n) => n.kind === 'private');
  if (privates.length === 0 && list.length > 0) items.push(item('FAIL', 'no private address (10.x / 172.16–31.x / 192.168.x) — phones cannot reach the laptop'));
  if (privates.length > 1) items.push(item('WARN', `${privates.length} private addresses (${privates.map((p) => `${p.adapter}=${p.address}`).join(', ')}) — make sure --ip is the Wi-Fi one`));
  let use = null;
  if (ip) {
    const owner = list.find((n) => n.address === ip);
    if (!owner) items.push(item('FAIL', `the laptop does not have ${ip} right now`));
    else {
      use = owner;
      if (owner.kind !== 'private') items.push(item('FAIL', `${ip} is not a private address — LAN mode refuses it`));
      if (adapterName) {
        const on = ipOnAdapter(nets, adapterName, ip);
        items.push(on === false ? item('FAIL', `${ip} is on "${owner.adapter}", not on the Wi-Fi adapter "${adapterName}"`) : on === null ? item('WARN', `cannot tell whether ${ip} belongs to "${adapterName}"`) : item('OK', `${ip} is on the Wi-Fi adapter "${adapterName}" — this is the address LAN mode would use`));
      } else items.push(item('OK', `${ip} is on "${owner.adapter}" — this is the address LAN mode would use`));
    }
  } else if (adapterName) {
    const cands = privates.filter((p) => p.adapter === adapterName);
    if (cands.length === 1) {
      use = cands[0];
      items.push(item('OK', `the Wi-Fi adapter "${adapterName}" has ${cands[0].address} — use --ip ${cands[0].address}`));
    } else items.push(item('WARN', `the Wi-Fi adapter "${adapterName}" has ${cands.length} private addresses`));
  } else if (privates.length === 1) {
    use = privates[0];
    items.push(item('INFO', `the only private address is ${privates[0].address} on "${privates[0].adapter}" (pass --ip / --ssid to confirm)`));
  }
  return { title: 'Network adapters (IPv4)', items, use };
}

export function portsSection(listeners, { ip }) {
  const items = [];
  for (const [what, port] of [['web', PORTS.web], ['game server', PORTS.server]]) {
    const s = portStatus(listeners, port);
    if (!s.listening) items.push(item('OK', `${port} (${what}): free`));
    else if (s.any) items.push(item('FAIL', `${port} (${what}): something listens on ALL addresses (${s.addresses.join(', ')}; pid ${s.pids.join(', ')}) — exposed beyond the laptop; stop it`));
    else if (s.loopbackOnly) items.push(item('WARN', `${port} (${what}): already in use on the laptop only (${s.addresses.join(', ')}; pid ${s.pids.join(', ')}) — stop it before start:lan`));
    else items.push(item('WARN', `${port} (${what}): listening on ${s.addresses.join(', ')} (pid ${s.pids.join(', ')})${ip && s.addresses.includes(ip) ? ' — a LAN gate is already running' : ''}`));
  }
  const m = portStatus(listeners, PORTS.mongo);
  if (!m.listening) items.push(item('FAIL', `${PORTS.mongo} (MongoDB): nothing listening`));
  else if (m.any) items.push(item('FAIL', `${PORTS.mongo} (MongoDB): listens on ALL addresses (${m.addresses.join(', ')}) — the database should be laptop-only`));
  else if (m.loopbackOnly) items.push(item('OK', `${PORTS.mongo} (MongoDB): laptop only (${m.addresses.join(', ')})`));
  else items.push(item('WARN', `${PORTS.mongo} (MongoDB): listening on ${m.addresses.join(', ')} — expected laptop only`));
  return { title: 'Ports (read-only)', items };
}

export function mongoSection({ tcp, service, config }) {
  const items = [];
  items.push(tcp.ok ? item('OK', `TCP connect to 127.0.0.1:${PORTS.mongo} works (connect + close only, no queries)`) : item('FAIL', `cannot connect to 127.0.0.1:${PORTS.mongo} (${tcp.reason})`));
  if (!service.found) items.push(item('WARN', 'Windows service "MongoDB" not found (started some other way?)'));
  else items.push(service.state === 'RUNNING' ? item('OK', 'service "MongoDB": RUNNING') : item('FAIL', `service "MongoDB": ${service.state ?? 'unknown'}`));
  if (config.found) items.push(config.startType?.startsWith('AUTO_START') ? item('OK', `start type ${config.startType} (starts after a reboot)`) : item('WARN', `start type ${config.startType ?? 'unknown'} — set it to Automatic so MongoDB is up after a reboot (owner action)`));
  return { title: 'MongoDB', items };
}

export function firewallSection(rules, { ip, adapterName, nets }) {
  const items = [];
  if (rules === null) {
    items.push(item('WARN', `could not read the firewall rule "${RULE_NAME}" (read-only query failed)`));
    return { title: `Firewall rule "${RULE_NAME}" (read-only)`, items };
  }
  if (rules.length === 0) {
    items.push(item(ip ? 'WARN' : 'INFO', `rule not present${ip ? ` — phones will be blocked; the owner runs (admin PowerShell) scripts\\lan-firewall.ps1 -Ip ${ip}` : ''}`));
    return { title: `Firewall rule "${RULE_NAME}" (read-only)`, items };
  }
  if (rules.length > 1) items.push(item('WARN', `${rules.length} rules with this name — re-run lan-firewall.ps1 (it replaces them)`));
  for (const r of rules) {
    items.push(item(ip && r.enabled && r.localAddress.includes(ip) ? 'OK' : 'INFO', `${r.enabled ? 'enabled' : 'DISABLED'} · ${r.direction} ${r.action} · ${r.protocol} ${r.localPort.join(',')} · local ${r.localAddress.join(',')} · remote ${r.remoteAddress.join(',')} · adapter ${r.interfaceAlias.join(',') || 'any'} · profile ${r.profile} · program ${r.program ? r.program.split(/[\\/]/).pop() : 'any'}`));
    const here = new Set(ipv4List(nets).map((n) => n.address));
    if (nets && !r.localAddress.some((a) => here.has(a))) items.push(item('INFO', `inactive here: the laptop does not have ${r.localAddress.join(',')} right now (the rule matches nothing on this network)`));
    if (ip && !r.localAddress.includes(ip)) items.push(item('FAIL', `the rule is for ${r.localAddress.join(',')}, not ${ip} — the owner re-runs lan-firewall.ps1 -Ip ${ip}`));
    if (r.localAddress.some((a) => /^any$/i.test(a))) items.push(item('FAIL', 'the rule allows ANY local address — too broad'));
    if (r.remoteAddress.some((a) => /^any$/i.test(a))) items.push(item('FAIL', 'the rule allows ANY remote address — too broad'));
    if (adapterName && r.interfaceAlias.length > 0 && !r.interfaceAlias.includes(adapterName)) items.push(item('WARN', `the rule is bound to adapter ${r.interfaceAlias.join(',')}, the Wi-Fi is "${adapterName}"`));
  }
  items.push(item('INFO', 'remove it after the night: scripts\\lan-firewall.ps1 -Remove (admin)'));
  return { title: `Firewall rule "${RULE_NAME}" (read-only)`, items };
}

export function buildSection({ webBuild, serverBuild, commitTime }) {
  const items = [];
  const fmt = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  for (const [what, file] of [['web LAN build apps/web/.next-lan/BUILD_ID', webBuild], ['server build apps/server/dist/main.js', serverBuild]]) {
    if (!file) items.push(item('WARN', `${what}: missing`));
    else if (commitTime && file.mtimeMs < commitTime * 1000) items.push(item('WARN', `${what}: ${fmt(file.mtimeMs)} — older than the last commit (${fmt(commitTime * 1000)})`));
    else items.push(item('OK', `${what}: ${fmt(file.mtimeMs)}`));
  }
  items.push(item('INFO', 'pnpm start:lan always rebuilds first (1–3 minutes), so an old build is never used for the night'));
  return { title: 'Production build', items };
}

export function startSection({ ip, ssid, adapter }) {
  const items = [];
  const shownIp = ip ?? '<ip>';
  items.push(item('INFO', `phones open: http://${shownIp}:3000/play (or scan the QR on the projector) · laptop: http://localhost:3000/host`));
  items.push(item('INFO', `start: pnpm start:lan --ip ${shownIp} --ssid "${ssid ?? '<approved Wi-Fi name>'}"${adapter ? ` --adapter "${adapter}"` : ''} --data real --real-approved`));
  items.push(item('INFO', 'real data over LAN needs the owner\'s explicit approval for this network on that day (--real-approved); otherwise use --data synthetic'));
  items.push(item('INFO', 'a Wi-Fi blip: phones are cut off and the game pauses; the same network back within 15 s (--grace) reopens, else everything stops'));
  return { title: 'Phone address and start command', items };
}

export function internetSection() {
  return { title: 'Internet', items: [item('INFO', 'NOT required — the game runs entirely on the laptop and the local Wi-Fi (not tested here: this check stays offline)')] };
}

export function cannotProveSection() {
  return {
    title: 'What this check cannot prove',
    items: [
      item('INFO', 'that a phone can actually reach the laptop: routers with client/AP isolation or guest networks block phone↔laptop traffic. Test from a phone: open http://<ip>:3000/play'),
      item('INFO', 'guest network / AP isolation → use the approved backup network (e.g. a dedicated travel router or a phone hotspot the owner approved) and re-run with its --ssid / --ip'),
      item('INFO', 'use a private home network; never a public/office Wi-Fi'),
      item('INFO', 'the laptop\'s address changed → re-run this check and start LAN mode with the new --ip (and the owner updates the firewall rule)'),
      item('INFO', 'firewall rule missing or for another address → the owner runs scripts\\lan-firewall.ps1 -Ip <ip> as administrator'),
    ],
  };
}

/** Plain-text report. */
export function formatReport(sections) {
  const lines = ['Board Batikh — LAN check (read-only)', ''];
  for (const s of sections) {
    lines.push(`■ ${s.title}`);
    for (const i of s.items) lines.push(`  [${i.status.padEnd(4)}] ${i.text}`);
    lines.push('');
  }
  const count = (st) => sections.reduce((n, s) => n + s.items.filter((i) => i.status === st).length, 0);
  lines.push(`Summary: ${count('OK')} OK · ${count('WARN')} WARN · ${count('FAIL')} FAIL`);
  return lines.join('\n');
}

export const hasFail = (sections) => sections.some((s) => s.items.some((i) => i.status === 'FAIL'));
