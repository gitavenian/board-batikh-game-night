/**
 * Network verification for LAN mode. `verifyNetwork` is pure (inputs: netsh text + networkInterfaces
 * snapshot); `systemProbe` gathers those inputs from Windows (read-only: `netsh wlan show interfaces`
 * and os.networkInterfaces()).
 */
import { execFile } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { ipOnAdapter } from './net.mjs';
import { parseWlanInterfaces, selectAdapter } from './netsh.mjs';

/**
 * Good only when the exact approved SSID is connected on the approved adapter (the pinned one when
 * `pinnedAdapter` is set, else `--adapter`, else the single adapter carrying that SSID) AND the exact
 * approved IP is present on that same adapter (os.networkInterfaces() keys = adapter names).
 * → { ok: true, adapter } | { ok: false, reason }
 */
export function verifyNetwork({ netshText, nets }, { ssid, ip, adapter, pinnedAdapter }) {
  const parsed = parseWlanInterfaces(netshText);
  const chosen = selectAdapter(parsed, { ssid, adapter: pinnedAdapter ?? adapter });
  if (!chosen.ok) return chosen;
  const owner = ipOnAdapter(nets, chosen.adapter.name, ip);
  if (owner === false) {
    const present = Object.values(nets ?? {}).flat().some((n) => n && (n.family === 'IPv4' || n.family === 4) && n.address === ip);
    return { ok: false, reason: present ? `the approved address ${ip} is on another adapter, not "${chosen.adapter.name}"` : `the laptop no longer has the approved address ${ip}` };
  }
  // os.networkInterfaces() names adapters like netsh does on Windows; an adapter missing there means
  // it has no address at all, so the approved IP must be elsewhere → fail closed.
  if (owner === null) return { ok: false, reason: `cannot confirm that ${ip} belongs to the Wi-Fi adapter "${chosen.adapter.name}"` };
  return { ok: true, adapter: chosen.adapter.name };
}

/** Runs `netsh wlan show interfaces` (read-only) with a timeout. Resolves the text, or '' on failure. */
export function readNetsh(timeoutMs = 4000) {
  return new Promise((resolve) => {
    // netsh exits non-zero when the WLAN service is stopped but still prints why — keep that text
    execFile('netsh', ['wlan', 'show', 'interfaces'], { encoding: 'utf8', windowsHide: true, timeout: timeoutMs }, (_error, stdout) => resolve(String(stdout ?? '')));
  });
}

/** A probe function for the guard: () => Promise<{ ok, reason?, adapter? }>. */
export function systemProbe(expect, { timeoutMs = 4000 } = {}) {
  return async () => verifyNetwork({ netshText: await readNetsh(timeoutMs), nets: networkInterfaces() }, expect());
}
