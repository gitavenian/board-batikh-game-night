'use client';

import { useEffect, useState } from 'react';

/**
 * Wavelength final-turn presentation (owner WL-RESULT-01 2026-12-14). The server decides the winner the moment the
 * last turn is scored (no further playable round, nothing changes on the server); the projector and the phones
 * first keep showing that completed board + scoring result for the game's "Final board" setting (owner D7 2026-12-14: default 6 s, 0–20 s), then the winner celebration.
 * Presentation only — `active` = the game finished while the view is still the scored `result` stage.
 */
export const FINAL_HOLD_MS = 6000;

export function useFinalHold(active: boolean, key: string, ms = FINAL_HOLD_MS): boolean {
  const [doneFor, setDoneFor] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => setDoneFor(key), ms);
    return () => clearTimeout(t);
  }, [active, key, ms]);
  return active && doneFor !== key;
}
