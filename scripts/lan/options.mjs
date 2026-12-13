/** Pure command-line parsing for scripts/run-lan.mjs (no I/O). */
import { isPrivateIPv4 } from './net.mjs';

export const DEFAULT_GRACE_S = 15;
export const MAX_GRACE_S = 300;
export const DEFAULT_POLL_MS = 2000;
export const MIN_POLL_MS = 500;

export const USAGE =
  'usage: node scripts/run-lan.mjs --ip <laptop-wifi-ip> --ssid "<approved Wi-Fi name>" --data <synthetic|real> [--real-approved] [--prod] [--adapter "<Wi-Fi adapter name>"] [--grace <seconds, 0 = stop at once>] [--poll-ms <ms>] [--print-plan]';

/** → { ok: true, options } | { ok: false, error } */
export function parseLanArgs(argv) {
  const value = (name) => {
    const i = argv.indexOf(name);
    if (i < 0) return undefined;
    const v = argv[i + 1];
    return v === undefined || v.startsWith('--') ? null : v;
  };
  const ip = value('--ip');
  const ssid = value('--ssid');
  const dataSet = value('--data');
  const adapter = value('--adapter');
  const graceRaw = value('--grace');
  const pollRaw = value('--poll-ms');
  const flags = { realApproved: argv.includes('--real-approved'), prod: argv.includes('--prod'), printPlan: argv.includes('--print-plan') };
  if (!ip || !ssid || !['synthetic', 'real'].includes(dataSet ?? '')) return { ok: false, error: USAGE };
  if (adapter === null) return { ok: false, error: '--adapter needs a name' };
  if (dataSet === 'real' && !flags.realApproved) return { ok: false, error: 'real data over LAN needs --real-approved (only after the owner authorises it for this network)' };
  if (!isPrivateIPv4(ip)) return { ok: false, error: `${ip} is not a private address` };
  let graceS = DEFAULT_GRACE_S;
  if (graceRaw !== undefined) {
    if (graceRaw === null || !/^\d+$/.test(graceRaw) || Number(graceRaw) > MAX_GRACE_S) return { ok: false, error: `--grace must be a whole number of seconds from 0 to ${MAX_GRACE_S}` };
    graceS = Number(graceRaw);
  }
  let pollMs = DEFAULT_POLL_MS;
  if (pollRaw !== undefined) {
    if (pollRaw === null || !/^\d+$/.test(pollRaw) || Number(pollRaw) < MIN_POLL_MS || Number(pollRaw) > 60000) return { ok: false, error: `--poll-ms must be a whole number from ${MIN_POLL_MS} to 60000` };
    pollMs = Number(pollRaw);
  }
  return { ok: true, options: { ip, ssid, dataSet, adapter: adapter ?? null, graceS, pollMs, ...flags } };
}
