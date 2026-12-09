'use client';

import { useEffect, useState } from 'react';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Keeps a component mounted while it plays its exit animation (motion.md: things leave with
 * ease-in over --dur-base = 320 ms by default). `closing` is true during that exit; with
 * reduced motion the component unmounts at once.
 */
export function usePresence(open: boolean, exitMs = 320): { mounted: boolean; closing: boolean } {
  const [prevOpen, setPrevOpen] = useState(open);
  const [lingering, setLingering] = useState(false);
  if (open !== prevOpen) {
    // adjust state while rendering (React's recommended pattern for "state derived from a prop change")
    setPrevOpen(open);
    setLingering(!open && !reducedMotion());
  }
  useEffect(() => {
    if (!lingering) return;
    const t = setTimeout(() => setLingering(false), exitMs);
    return () => clearTimeout(t);
  }, [lingering, exitMs]);
  return { mounted: open || lingering, closing: !open && lingering };
}

/** The value, or — while it is gone (null) — the last one it had (so a closing component keeps its content). */
export function useLastDefined<T>(value: T | null | undefined): T | null {
  const [last, setLast] = useState<T | null>(value ?? null);
  if (value != null && value !== last) setLast(value);
  return value ?? last;
}
