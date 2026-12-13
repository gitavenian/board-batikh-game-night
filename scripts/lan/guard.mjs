/**
 * LAN guard state machine (P1-5 reconnection grace). Pure: the network probe, the clock, the gates and
 * the shutdown are injected, so it is unit-tested without touching any network.
 *
 *   OPEN ──(any uncertainty: probe not ok / throws / times out)──▶ close BOTH gates FIRST ──▶ SUSPENDED
 *   SUSPENDED ──(2 consecutive verified probes: same SSID + same IP + same adapter)──▶ reopen gates ──▶ OPEN
 *   SUSPENDED ──(deadline = grace passed)──▶ full shutdown (exit 3)
 *   grace 0 ──▶ any uncertainty = immediate full shutdown (the pre-2026-12-13 behaviour)
 *   a gate failing to close or to reopen ──▶ immediate full shutdown
 *
 * Gates are never opened by anything except a verified probe, and only on the approved address.
 */

export const REOPEN_STREAK = 2;

/** Rejects when `promise` does not settle within `ms`. */
export function withTimeout(promise, ms, what = 'operation') {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      t = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(t));
}

export class LanGuard {
  /**
   * @param {object} o
   * @param {() => Promise<{ok: boolean, reason?: string, adapter?: string}>} o.probe
   * @param {() => number} o.now
   * @param {{ close: () => Promise<void>, open: () => Promise<void> }} o.gates
   * @param {(code: number, message: string) => void} o.shutdown  full stop (kills everything, exits)
   * @param {number} o.graceMs  0 = immediate shutdown
   * @param {number} [o.probeTimeoutMs]
   * @param {string} o.ssid
   * @param {string} o.ip
   * @param {(line: string) => void} [o.log]
   * @param {string} [o.restartHint]
   */
  constructor(o) {
    this.probe = o.probe;
    this.now = o.now;
    this.gates = o.gates;
    this.shutdownFn = o.shutdown;
    this.graceMs = Math.max(0, o.graceMs ?? 0);
    this.probeTimeoutMs = o.probeTimeoutMs ?? 4000;
    this.ssid = o.ssid;
    this.ip = o.ip;
    this.log = o.log ?? (() => undefined);
    this.restartHint = o.restartHint ?? 'restart LAN mode once the laptop is back on the approved Wi-Fi';
    this.state = 'open';
    this.deadline = null;
    this.goodStreak = 0;
    this.busy = false;
    this.suspendedAt = null;
  }

  async safeProbe() {
    try {
      const r = await withTimeout(Promise.resolve().then(() => this.probe()), this.probeTimeoutMs, 'network check');
      return r && r.ok === true ? r : { ok: false, reason: r?.reason ?? 'network check returned no result' };
    } catch (error) {
      return { ok: false, reason: `network check failed (${error instanceof Error ? error.message : String(error)})` };
    }
  }

  stop(code, message) {
    if (this.state === 'stopped') return;
    this.state = 'stopped';
    this.shutdownFn(code, message);
  }

  /** One poll. Never overlaps itself (a slow probe makes the next poll a no-op). */
  async tick() {
    if (this.busy || this.state === 'stopped') return this.state;
    this.busy = true;
    try {
      const r = await this.safeProbe();
      if (this.state === 'open') await this.whileOpen(r);
      else if (this.state === 'suspended') await this.whileSuspended(r);
      return this.state;
    } finally {
      this.busy = false;
    }
  }

  async whileOpen(r) {
    if (r.ok) return;
    if (this.graceMs === 0) {
      // old behaviour: no grace → stop everything at once (children are killed, nothing listens any more)
      this.stop(3, `${r.reason}. ${this.restartHint}`);
      return;
    }
    // Cut phones off BEFORE anything else (both gates), then explain.
    try {
      await this.gates.close();
    } catch (error) {
      this.stop(3, `a LAN gate did not close (${error instanceof Error ? error.message : String(error)}) — stopping everything`);
      return;
    }
    this.state = 'suspended';
    this.suspendedAt = this.now();
    this.deadline = this.suspendedAt + this.graceMs;
    this.goodStreak = 0;
    this.log(`⚠ network uncertain (${r.reason}) — phones cut off; laptop still works; waiting up to ${Math.round(this.graceMs / 1000)} s for "${this.ssid}" (${this.ip})`);
  }

  async whileSuspended(r) {
    // The deadline is strict: once the grace is over nothing reopens, even after a good probe.
    if (this.now() >= this.deadline) {
      this.stop(3, `"${this.ssid}" (${this.ip}) did not come back within ${Math.round(this.graceMs / 1000)} s${r.ok ? '' : ` (${r.reason})`} — stopping everything. ${this.restartHint}`);
      return;
    }
    this.goodStreak = r.ok ? this.goodStreak + 1 : 0;
    if (this.goodStreak < REOPEN_STREAK) return;
    try {
      await this.gates.open();
    } catch (error) {
      this.stop(3, `a LAN gate did not reopen (${error instanceof Error ? error.message : String(error)}) — stopping everything. ${this.restartHint}`);
      return;
    }
    this.state = 'open';
    this.deadline = null;
    this.goodStreak = 0;
    this.log(`✔ "${this.ssid}" (${this.ip}) verified again — phones can reconnect. A running game stays PAUSED until someone taps Resume — it never resumes by itself.`);
  }
}
