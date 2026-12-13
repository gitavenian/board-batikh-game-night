// check:lan pure parsing / evaluation — synthetic samples only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adaptersSection, firewallSection, formatReport, hasFail, mongoSection, parseFirewallJson, parseNetstatListening, parseScQc, parseScQuery, portStatus, portsSection, wifiSection } from '../check.mjs';
import { parseWlanInterfaces } from '../netsh.mjs';

const NETSTAT = `
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1100
  TCP    127.0.0.1:27017        0.0.0.0:0              LISTENING       4200
  TCP    0.0.0.0:3000           0.0.0.0:0              ABHÖREN         5000
  TCP    127.0.0.1:4000         0.0.0.0:0              LISTENING       5100
  TCP    127.0.0.1:4000         127.0.0.1:50000        ESTABLISHED     5100
  TCP    [::]:3000              [::]:0                 LISTENING       5000
  TCP    [::1]:9229             [::]:0                 LISTENING       6000
  UDP    0.0.0.0:5353           *:*                                    7000
`;

test('netstat: listening sockets only (language-independent), IPv4 + IPv6', () => {
  const l = parseNetstatListening(NETSTAT);
  assert.deepEqual(l.map((x) => `${x.address}:${x.port}`), ['0.0.0.0:135', '127.0.0.1:27017', '0.0.0.0:3000', '127.0.0.1:4000', ':::3000', '::1:9229']);
  assert.deepEqual(portStatus(l, 3000), { listening: true, any: true, loopbackOnly: false, addresses: ['0.0.0.0', '::'], pids: [5000] });
  assert.equal(portStatus(l, 4000).loopbackOnly, true);
  assert.equal(portStatus(l, 1234).listening, false);
  const s = portsSection(l, {});
  assert.equal(s.items[0].status, 'FAIL'); // 3000 on all addresses
  assert.equal(s.items[1].status, 'WARN'); // 4000 in use on loopback
  assert.equal(s.items[2].status, 'OK'); // mongo laptop-only
  assert.deepEqual(portsSection([], {}).items.map((i) => i.status), ['OK', 'OK', 'FAIL']);
});

test('sc query / qc parsing', () => {
  assert.deepEqual(parseScQuery('SERVICE_NAME: MongoDB\n        TYPE               : 10  WIN32_OWN_PROCESS\n        STATE              : 4  RUNNING\n'), { found: true, state: 'RUNNING' });
  assert.deepEqual(parseScQuery('[SC] EnumQueryServicesStatus:OpenService FAILED 1060:\n\nThe specified service does not exist as an installed service.'), { found: false, state: null });
  assert.deepEqual(parseScQc('        START_TYPE         : 2   AUTO_START  (DELAYED)\n'), { found: true, startType: 'AUTO_START (DELAYED)' });
  assert.deepEqual(parseScQc('        START_TYPE         : 3   DEMAND_START\n'), { found: true, startType: 'DEMAND_START' });
  const m = mongoSection({ tcp: { ok: false, reason: 'ECONNREFUSED' }, service: { found: true, state: 'STOPPED' }, config: { found: true, startType: 'DEMAND_START' } });
  assert.deepEqual(m.items.map((i) => i.status), ['FAIL', 'FAIL', 'WARN']);
});

test('firewall JSON → rule summary; wrong address / ANY scope flagged; missing rule explained', () => {
  const json = JSON.stringify([{ Enabled: 'True', Direction: 'Inbound', Action: 'Allow', Profile: 'Any', LocalAddress: ['192.168.50.10'], RemoteAddress: ['192.168.50.0/255.255.255.0'], Protocol: 'TCP', LocalPort: ['3000', '4000'], InterfaceAlias: ['Wi-Fi'], Program: 'C:\\Program Files\\nodejs\\node.exe' }]);
  const rules = parseFirewallJson(json);
  assert.equal(rules[0].enabled, true);
  const nets = { 'Wi-Fi': [{ family: 'IPv4', address: '192.168.50.10' }] };
  assert.equal(firewallSection(rules, { ip: '192.168.50.10', adapterName: 'Wi-Fi', nets }).items[0].status, 'OK');
  assert.ok(firewallSection(rules, { ip: '192.168.60.2', nets }).items.some((i) => i.status === 'FAIL'));
  assert.ok(firewallSection(rules, { nets: {} }).items.some((i) => /inactive here/.test(i.text)));
  const any = parseFirewallJson(JSON.stringify({ Enabled: 'True', LocalAddress: 'Any', RemoteAddress: 'Any', LocalPort: '3000' }));
  assert.equal(any.length, 1);
  assert.equal(firewallSection(any, { nets }).items.filter((i) => i.status === 'FAIL').length, 2);
  assert.deepEqual(parseFirewallJson('[]'), []);
  assert.equal(parseFirewallJson(''), null);
  assert.match(firewallSection([], { ip: '192.168.50.10', nets }).items[0].text, /lan-firewall\.ps1 -Ip 192\.168\.50\.10/);
});

test('adapters: VPN/CGNAT, link-local, several private addresses, missing --ip', () => {
  const nets = {
    'Wi-Fi': [{ family: 'IPv4', address: '192.168.50.10', internal: false }],
    'SomeVPN': [{ family: 'IPv4', address: '100.64.0.1', internal: false }],
    Ethernet: [{ family: 'IPv4', address: '169.254.10.1', internal: false }],
    'vEthernet (WSL)': [{ family: 'IPv4', address: '172.20.0.1', internal: false }],
    'Loopback Pseudo-Interface 1': [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
  };
  const s = adaptersSection(nets, { ip: '192.168.50.10', adapterName: 'Wi-Fi' });
  const t = s.items.map((i) => `${i.status} ${i.text}`).join('\n');
  assert.match(t, /WARN "SomeVPN": 100\.64\.0\.1 \(CGNAT/);
  assert.match(t, /WARN "Ethernet": 169\.254\.10\.1 \(LINK-LOCAL/);
  assert.match(t, /WARN "vEthernet \(WSL\)".*VPN\/virtual/);
  assert.match(t, /WARN 2 private addresses/);
  assert.match(t, /OK 192\.168\.50\.10 is on the Wi-Fi adapter "Wi-Fi"/);
  assert.equal(adaptersSection(nets, { ip: '192.168.99.9' }).items.at(-1).status, 'FAIL');
  assert.ok(adaptersSection({ Ethernet: [{ family: 'IPv4', address: '8.8.4.4' }] }, {}).items.some((i) => i.status === 'FAIL' && /no private address/.test(i.text)));
});

test('report formatting + wifi section + strict detection', () => {
  const wlan = parseWlanInterfaces('\n    Name : Wi-Fi\n    State : connected\n    SSID : HomeNet\n    AP BSSID : aa:bb:cc:dd:ee:ff\n');
  const w = wifiSection(wlan, { ssid: 'HomeNet' });
  assert.equal(w.selected, 'Wi-Fi');
  const bad = wifiSection(wlan, { ssid: 'Other' });
  const text = formatReport([w, bad]);
  assert.match(text, /^Board Batikh — LAN check \(read-only\)/);
  assert.match(text, /■ Wi-Fi \(per wireless adapter\)\n {2}\[OK {2}\] adapter "Wi-Fi": connected · SSID "HomeNet"/);
  assert.match(text, /\[FAIL\] the Wi-Fi is "HomeNet", not the approved "Other"/);
  assert.match(text, /Summary: \d+ OK · 0 WARN · 1 FAIL$/);
  assert.equal(hasFail([w]), false);
  assert.equal(hasFail([bad]), true);
});
