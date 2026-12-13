/**
 * Pure IPv4 helpers for the LAN launcher, the web gate and check:lan (no I/O).
 * Private = RFC 1918 only (10/8, 172.16/12, 192.168/16) — the same rule as the server's isPrivateIPv4
 * (apps/server/src/config/env.schema.ts).
 */

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** The four octets of a dotted IPv4 address, or null. */
export function octets(ip) {
  const m = IPV4.exec(String(ip ?? '').trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((x) => x >= 0 && x <= 255) ? parts : null;
}

export function isPrivateIPv4(ip) {
  const o = octets(ip);
  if (!o) return false;
  const [a, b] = o;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** 'private' | 'loopback' | 'link-local' | 'cgnat' | 'public' | 'invalid' */
export function classifyIPv4(ip) {
  const o = octets(ip);
  if (!o) return 'invalid';
  const [a, b] = o;
  if (isPrivateIPv4(ip)) return 'private';
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return 'link-local';
  if (a === 100 && b >= 64 && b <= 127) return 'cgnat';
  return 'public';
}

/**
 * Validates the address a LAN gate may bind to. Production: a private IPv4 only (never 0.0.0.0,
 * never loopback, never public). `allowLoopbackForTests` lets automated tests bind 127.0.0.1 — the
 * launcher never passes it.
 */
export function gateIpProblem(ip, { allowLoopbackForTests = false } = {}) {
  if (allowLoopbackForTests && ip === '127.0.0.1') return null;
  if (!isPrivateIPv4(ip)) return `${ip} is not a private IPv4 address (10.x, 172.16–31.x, 192.168.x)`;
  return null;
}

/** Adapter names that usually belong to VPNs / virtual switches (heuristic, for warnings only). */
export const VIRTUAL_ADAPTER =
  /vpn|virtual|vethernet|hyper-v|wsl|vmware|virtualbox|vbox|tap|tun|wireguard|tailscale|zerotier|hamachi|nordlynx|openvpn|loopback|docker|bluetooth/i;

/**
 * IPv4 addresses per adapter from os.networkInterfaces() (keys are adapter names on Windows).
 * → [{ adapter, address, kind, internal }]
 */
export function ipv4List(nets) {
  const out = [];
  for (const [adapter, list] of Object.entries(nets ?? {})) {
    for (const n of list ?? []) {
      const family = n?.family === 4 ? 'IPv4' : n?.family;
      if (family !== 'IPv4') continue;
      out.push({ adapter, address: n.address, kind: classifyIPv4(n.address), internal: !!n.internal });
    }
  }
  return out;
}

/**
 * Does `ip` belong to `adapter`? true / false, or null when it cannot be determined (no adapter
 * name, or os.networkInterfaces() does not list that adapter under the same name).
 */
export function ipOnAdapter(nets, adapter, ip) {
  const list = ipv4List(nets);
  if (!list.some((n) => n.address === ip)) return false;
  if (!adapter || !Object.prototype.hasOwnProperty.call(nets ?? {}, adapter)) return null;
  return list.some((n) => n.adapter === adapter && n.address === ip);
}
