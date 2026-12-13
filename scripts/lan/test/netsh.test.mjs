// node --test scripts/lan/test/  — synthetic netsh samples only (no real network names)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseWlanInterfaces, selectAdapter } from '../netsh.mjs';
import { verifyNetwork } from '../probe.mjs';

const block = ({ name, state = 'connected', ssid = 'HomeNet', bssid = 'aa:bb:cc:dd:ee:ff', extra = '' }) => `
    Name                   : ${name}
    Description            : Synthetic Wireless Adapter
    GUID                   : 01234567-89ab-cdef-0123-456789abcdef
    Physical address       : 11:22:33:44:55:66
    Interface type         : Primary
    State                  : ${state}
${state === 'connected' ? `    SSID                   : ${ssid}
    AP BSSID               : ${bssid}
    BSSID                  : ${bssid}
    Band                   : 5 GHz
    Profile                : ${ssid}
${extra}` : ''}    Hosted network status  : Not available
`;
const one = (b) => `\nThere is 1 interface on the system:\n${block(b)}`;
const many = (...bs) => `\nThere are ${bs.length} interfaces on the system:\n${bs.map(block).join('')}`;

test('single connected adapter: name, state, SSID (BSSID / extra fields ignored)', () => {
  const p = parseWlanInterfaces(one({ name: 'Wi-Fi', extra: '    QoS Map Configured          : 0\n    Some Future Field : a:b:c\n' }));
  assert.equal(p.status, 'ok');
  assert.deepEqual(p.interfaces.map(({ name, state, ssid, connected }) => ({ name, state, ssid, connected })), [{ name: 'Wi-Fi', state: 'connected', ssid: 'HomeNet', connected: true }]);
  assert.deepEqual(selectAdapter(p, { ssid: 'HomeNet' }).adapter.name, 'Wi-Fi');
  assert.equal(selectAdapter(p, { ssid: 'homenet' }).ok, false, 'SSID match is exact (case-sensitive)');
});

test('multiple adapters: picks the one on the approved SSID; --adapter restricts to that block', () => {
  const p = parseWlanInterfaces(many({ name: 'Wi-Fi', ssid: 'Office' }, { name: 'Wi-Fi 2', ssid: 'HomeNet' }));
  assert.equal(p.interfaces.length, 2);
  assert.equal(selectAdapter(p, { ssid: 'HomeNet' }).adapter.name, 'Wi-Fi 2');
  const r = selectAdapter(p, { ssid: 'HomeNet', adapter: 'Wi-Fi' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /"Office", not the approved "HomeNet"/);
  assert.equal(selectAdapter(p, { ssid: 'HomeNet', adapter: 'wi-fi 2' }).ok, true, 'adapter name is case-insensitive');
  assert.match(selectAdapter(p, { ssid: 'HomeNet', adapter: 'Ethernet' }).reason, /no wireless adapter named/);
});

test('the approved SSID on two adapters is ambiguous → refuse unless --adapter', () => {
  const p = parseWlanInterfaces(many({ name: 'Wi-Fi' }, { name: 'USB Wi-Fi' }));
  const r = selectAdapter(p, { ssid: 'HomeNet' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /2 adapters/);
  assert.equal(selectAdapter(p, { ssid: 'HomeNet', adapter: 'USB Wi-Fi' }).adapter.name, 'USB Wi-Fi');
});

test('disconnected adapter → not connected (no SSID read)', () => {
  const p = parseWlanInterfaces(one({ name: 'Wi-Fi', state: 'disconnected' }));
  assert.equal(p.interfaces[0].connected, false);
  assert.equal(p.interfaces[0].ssid, null);
  assert.match(selectAdapter(p, { ssid: 'HomeNet' }).reason, /no wireless adapter is connected/);
  assert.match(selectAdapter(p, { ssid: 'HomeNet', adapter: 'Wi-Fi' }).reason, /not connected/);
});

test('hidden / blank SSID never matches', () => {
  const p = parseWlanInterfaces(one({ name: 'Wi-Fi', ssid: '' }));
  assert.equal(p.interfaces[0].ssid, null);
  assert.match(selectAdapter(p, { ssid: 'HomeNet' }).reason, /unnamed\/hidden/);
});

test('no wireless service / no interface / unknown text → fail closed', () => {
  const down = parseWlanInterfaces('\nThe Wireless AutoConfig Service (wlansvc) is not running.\n');
  assert.equal(down.status, 'no-service');
  assert.match(selectAdapter(down, { ssid: 'HomeNet' }).reason, /WLAN AutoConfig/);
  assert.equal(parseWlanInterfaces('\nThere is no wireless interface on the system.\n').status, 'no-interfaces');
  assert.equal(parseWlanInterfaces('').status, 'unrecognised');
  assert.equal(selectAdapter(parseWlanInterfaces('garbage'), { ssid: 'HomeNet' }).ok, false);
});

test('another display language (German field values) → not "connected" → refused', () => {
  const de = '\n    Name                   : WLAN\n    Beschreibung           : X\n    Status                 : Verbunden\n    SSID                   : HomeNet\n';
  const p = parseWlanInterfaces(de);
  assert.equal(p.interfaces[0].connected, false);
  assert.equal(selectAdapter(p, { ssid: 'HomeNet' }).ok, false);
});

test('verifyNetwork: approved SSID + IP on that adapter; IP missing / on another adapter / pinned adapter changed → not ok', () => {
  const text = many({ name: 'Wi-Fi' }, { name: 'Wi-Fi 2', ssid: 'Other' });
  const nets = { 'Wi-Fi': [{ family: 'IPv4', address: '192.168.50.10', internal: false }], Ethernet: [{ family: 'IPv4', address: '10.0.0.5', internal: false }] };
  const exp = { ssid: 'HomeNet', ip: '192.168.50.10' };
  assert.deepEqual(verifyNetwork({ netshText: text, nets }, exp), { ok: true, adapter: 'Wi-Fi' });
  assert.match(verifyNetwork({ netshText: text, nets: { 'Wi-Fi': [] } }, exp).reason, /no longer has the approved address/);
  assert.match(verifyNetwork({ netshText: text, nets: { 'Wi-Fi': [], Ethernet: [{ family: 'IPv4', address: '192.168.50.10' }] } }, exp).reason, /on another adapter/);
  assert.equal(verifyNetwork({ netshText: text, nets }, { ...exp, pinnedAdapter: 'Wi-Fi 2' }).ok, false);
  // the Wi-Fi adapter has no address listed while the IP sits on another adapter → cannot confirm → refuse
  assert.match(verifyNetwork({ netshText: text, nets: { 'Some VPN': [{ family: 4, address: '192.168.50.10' }] } }, exp).reason, /cannot confirm/);
});
