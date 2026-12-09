'use client';

import { useEffect, useState } from 'react';

/**
 * Menu selection (owner review 2026-12-08): one selected tile at a time; choosing another tile moves
 * the selection; a click / tap anywhere outside the tiles closes the details.
 */
export function useTileSelection() {
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    if (!selected) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('[data-game-tile]')) setSelected(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [selected]);
  return [selected, setSelected] as const;
}
