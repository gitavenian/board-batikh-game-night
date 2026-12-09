import { Injectable } from '@nestjs/common';

/**
 * Pre-game connection check (owner 2026-12-09) — TEMPORARY, IN-MEMORY, ANONYMOUS.
 * A phone opens /checkphone, gets a random device id (its own browser storage) and runs the check.
 * Nothing here touches the database: no players, sessions, nights, results or content history.
 * The verified result survives disconnects (phones lock during Secret Santa); the host can clear it.
 * Refreshing the same browser keeps the same device id → the verified count never inflates.
 */
export const DEVICE_ID = /^[a-f0-9]{32}$/;
export const STEP_KEYS = ['frontend', 'backend', 'socket', 'roundtrip', 'image', 'browser', 'reconnect'] as const;
export type StepKey = (typeof STEP_KEYS)[number];
export type StepState = 'ok' | 'failed' | 'skipped';

export interface CheckDevice {
  label: number;
  firstSeen: number;
  lastSeen: number;
  sockets: Set<string>;
  verifiedAt: number | null;
  lastResult: Partial<Record<StepKey, StepState>> | null;
  lastReportAt: number | null;
  browser: string | null;
  rttMs: number | null;
  connects: number;
}

const MAX_DEVICES = 150;

@Injectable()
export class PrecheckService {
  private readonly devices = new Map<string, CheckDevice>();
  private nextLabel = 1;
  private clearedAt: number | null = null;

  /** Registers a device (or returns the known one). Null when the temporary list is full. */
  connect(deviceId: string, socketId: string): CheckDevice | null {
    let d = this.devices.get(deviceId);
    if (!d) {
      if (this.devices.size >= MAX_DEVICES) return null;
      d = { label: this.nextLabel++, firstSeen: Date.now(), lastSeen: Date.now(), sockets: new Set(), verifiedAt: null, lastResult: null, lastReportAt: null, browser: null, rttMs: null, connects: 0 };
      this.devices.set(deviceId, d);
    }
    d.sockets.add(socketId);
    d.connects += 1;
    d.lastSeen = Date.now();
    return d;
  }

  disconnect(deviceId: string, socketId: string): void {
    const d = this.devices.get(deviceId);
    if (!d) return;
    d.sockets.delete(socketId);
    d.lastSeen = Date.now();
  }

  seen(deviceId: string, rttMs?: number): void {
    const d = this.devices.get(deviceId);
    if (!d) return;
    d.lastSeen = Date.now();
    if (typeof rttMs === 'number') d.rttMs = Math.round(rttMs);
  }

  /** The phone's own step results. Verified only when every required step passed. */
  report(deviceId: string, steps: Partial<Record<StepKey, StepState>>, browser: string): boolean {
    const d = this.devices.get(deviceId);
    if (!d) return false;
    d.lastResult = steps;
    d.lastReportAt = Date.now();
    d.browser = browser;
    d.lastSeen = Date.now();
    const ok = STEP_KEYS.every((k) => steps[k] === 'ok');
    if (ok) d.verifiedAt = Date.now();
    return ok;
  }

  status() {
    const list = [...this.devices.values()].sort((a, b) => a.label - b.label);
    return {
      verified: list.filter((d) => d.verifiedAt).length,
      connected: list.filter((d) => d.sockets.size > 0).length,
      seen: list.length,
      clearedAt: this.clearedAt,
      devices: list.map((d) => ({
        label: `Device ${d.label}`,
        connected: d.sockets.size > 0,
        verified: !!d.verifiedAt,
        verifiedAt: d.verifiedAt,
        lastSeen: d.lastSeen,
        failedSteps: d.lastResult ? STEP_KEYS.filter((k) => d.lastResult![k] === 'failed') : [],
        browser: d.browser,
        rttMs: d.rttMs,
        connects: d.connects,
      })),
    };
  }

  clear(): void {
    this.devices.clear();
    this.nextLabel = 1;
    this.clearedAt = Date.now();
  }
}
