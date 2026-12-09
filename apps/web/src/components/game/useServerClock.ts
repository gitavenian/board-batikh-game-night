'use client';

import { useEffect, useState } from 'react';

/**
 * Server-time helpers (design.md Topic 8: the timer travels as an absolute end time + the server's
 * "now"; every device counts down itself). The clock offset is measured when a view arrives.
 */
export function useNow(active: boolean, everyMs = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [active, everyMs]);
  return now;
}

/** Milliseconds left until a server end time, given the server's "now" at the moment the view was built. */
export function msLeft(endsAt: number, serverNow: number, receivedAt: number, now: number): number {
  const offset = serverNow - receivedAt; // server clock − device clock
  return Math.max(0, endsAt - (now + offset));
}

export function formatClock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
