/**
 * Pure parser for `netsh wlan show interfaces` (Windows) — one block per wireless adapter.
 *
 * Every adapter block starts with a "Name : …" line. Only Name / Description / State / SSID are used;
 * BSSID / "AP BSSID", Profile and any other (extra or unknown) fields are ignored, values may contain
 * colons (GUIDs, MAC addresses). Output in another Windows display language has other field names:
 * nothing is recognised then, which callers treat as "unknown" → fail closed (refuse / cut phones off).
 */

const SERVICE_DOWN = /wlansvc|wireless autoconfig service|is not running|there is no wireless interface|no wireless interface/i;

/**
 * → { status: 'ok' | 'no-service' | 'no-interfaces' | 'unrecognised', interfaces: [{ name, description, state, ssid, connected }] }
 */
export function parseWlanInterfaces(text) {
  const raw = String(text ?? '');
  const interfaces = [];
  let current = null;
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*([^:]+?)\s*:\s?(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].trim().toLowerCase();
    const value = m[2].trim();
    if (key === 'name') {
      current = { name: value, description: null, state: null, ssid: null, connected: false };
      interfaces.push(current);
      continue;
    }
    if (!current) continue;
    if (key === 'description') current.description = value || null;
    else if (key === 'state') current.state = value.toLowerCase() || null;
    else if (key === 'ssid') current.ssid = value.length > 0 ? value : null; // hidden / blank SSID → null
    // everything else (AP BSSID, BSSID, Profile, Signal, …) is ignored on purpose
  }
  for (const i of interfaces) i.connected = i.state === 'connected';
  if (interfaces.length > 0) return { status: 'ok', interfaces };
  if (SERVICE_DOWN.test(raw)) return { status: /no wireless interface/i.test(raw) ? 'no-interfaces' : 'no-service', interfaces };
  if (/there (is|are) 0 interfaces?/i.test(raw)) return { status: 'no-interfaces', interfaces };
  return { status: 'unrecognised', interfaces };
}

/**
 * Picks the wireless adapter that carries the approved Wi-Fi.
 *  - `adapter` given → only that block counts (exact name, case-insensitive), it must be connected to exactly `ssid`.
 *  - otherwise the approved SSID must be connected on exactly ONE adapter (two → ambiguous → refuse).
 * → { ok: true, adapter: { name, … } } | { ok: false, reason }
 */
export function selectAdapter(parsed, { ssid, adapter } = {}) {
  if (!parsed || parsed.status !== 'ok') {
    const why = { 'no-service': 'the Windows wireless service (WLAN AutoConfig) is not running', 'no-interfaces': 'no wireless adapter was found', unrecognised: 'the Wi-Fi status could not be read (unrecognised netsh output)' };
    return { ok: false, reason: why[parsed?.status] ?? 'the Wi-Fi status could not be read' };
  }
  if (adapter) {
    const block = parsed.interfaces.filter((i) => i.name.toLowerCase() === String(adapter).toLowerCase());
    if (block.length === 0) return { ok: false, reason: `no wireless adapter named "${adapter}"` };
    if (block.length > 1) return { ok: false, reason: `more than one wireless adapter is named "${adapter}"` };
    const a = block[0];
    if (!a.connected) return { ok: false, reason: `adapter "${a.name}" is not connected (state: ${a.state ?? 'unknown'})` };
    if (a.ssid !== ssid) return { ok: false, reason: `adapter "${a.name}" is on ${a.ssid ? `"${a.ssid}"` : 'an unnamed/hidden network'}, not the approved "${ssid}"` };
    return { ok: true, adapter: a };
  }
  const matches = parsed.interfaces.filter((i) => i.connected && i.ssid === ssid);
  if (matches.length === 1) return { ok: true, adapter: matches[0] };
  if (matches.length > 1) return { ok: false, reason: `the approved Wi-Fi "${ssid}" is connected on ${matches.length} adapters (${matches.map((m) => m.name).join(', ')}) — choose one with --adapter "<name>"` };
  const connected = parsed.interfaces.filter((i) => i.connected);
  if (connected.length === 0) return { ok: false, reason: 'no wireless adapter is connected' };
  return { ok: false, reason: `the Wi-Fi is ${connected.map((c) => (c.ssid ? `"${c.ssid}"` : 'an unnamed/hidden network')).join(' / ')}, not the approved "${ssid}"` };
}
