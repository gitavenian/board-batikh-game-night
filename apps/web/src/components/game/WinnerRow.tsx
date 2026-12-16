'use client';

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { PublicPlayer } from '@board-batikh/shared';

/**
 * SYS-UI-04 / HC-UI-02 / HM-UI-09 (owner 2026-12-16): every winner is shown with their own avatar AND their own
 * sticker, spaced so avatars, stickers and names never overlap. A single winner keeps the game's original layout
 * exactly (no inline overrides); with shared winners the avatars shrink with the count and each sticker is scaled
 * to its avatar, with a gap wider than the sticker's overhang. The game's own classes keep its look (sticker
 * animation, shadows, avatar style).
 */
export function winnerSize(count: number, sizes: readonly [one: number, two: number, few: number, many: number]): number {
  return count <= 1 ? sizes[0] : count === 2 ? sizes[1] : count <= 4 ? sizes[2] : sizes[3];
}

export function WinnerRow({
  winners,
  sizes,
  renderAvatar,
  sticker,
  stickerAlt,
  className,
  itemClassName,
  stickerClassName,
  itemStyle,
  stickerAt = 'bottom',
  maxWidth = 1600,
}: {
  winners: PublicPlayer[];
  sizes: readonly [number, number, number, number];
  renderAvatar: (p: PublicPlayer, size: number, i: number) => ReactNode;
  sticker: string | null;
  stickerAlt: string;
  className?: string;
  itemClassName?: string;
  stickerClassName?: string;
  itemStyle?: (i: number) => CSSProperties | undefined;
  /** where a shared winner's sticker sits on its avatar (EAY: top, so the polaroid caption stays readable) */
  stickerAt?: 'top' | 'bottom';
  maxWidth?: number;
}) {
  const n = winners.length;
  const size = winnerSize(n, sizes);
  const shared = n > 1;
  const s = Math.round(size * 0.6);
  const stickerStyle: CSSProperties | undefined = shared
    ? { width: s, height: s, right: -Math.round(size * 0.26), ...(stickerAt === 'top' ? { top: -Math.round(size * 0.18), bottom: 'auto' } : { bottom: -Math.round(size * 0.1) }) }
    : undefined;
  const rowStyle: CSSProperties | undefined = shared
    ? { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'flex-end', width: 'max-content', gap: `${Math.round(size * 0.24)}px ${Math.round(size * 0.46)}px`, maxWidth }
    : undefined;
  return (
    <div className={className} style={rowStyle} data-winner-row={n}>
      {winners.map((p, i) => (
        <span key={p.id} className={itemClassName} style={itemStyle?.(i)} data-winner-tile={p.id}>
          {renderAvatar(p, size, i)}
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
          {sticker ? <img className={stickerClassName} src={sticker} alt={stickerAlt} style={stickerStyle} data-winner-sticker={p.id} /> : null}
        </span>
      ))}
    </div>
  );
}

/**
 * SYS-UI-04 (2026-12-16): the shared winners' names headline (e.g. nine tied leaders) stays readable and on the stage.
 * Only for shared wins (a single winner keeps the game's original size exactly): the headline wraps at the game's own
 * font, starting at `start` px (or the game's CSS size), and steps down only while it is taller than `maxHeight`
 * stage px — never below `min` px. The returned ref goes on the headline element.
 */
export function useFitHeadline<T extends HTMLElement>(active: boolean, text: string, maxHeight: number, start?: number, min = 40) {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    let alive = true;
    const run = () => {
      if (!alive) return;
      el.style.fontSize = start ? `${start}px` : '';
      let size = parseFloat(getComputedStyle(el).fontSize);
      while (el.scrollHeight > maxHeight + 1 && size > min) {
        size = Math.max(min, size - 4);
        el.style.fontSize = `${size}px`;
      }
    };
    run();
    void document.fonts?.ready.then(run);
    return () => {
      alive = false;
    };
  }, [active, text, maxHeight, start, min]);
  return ref;
}

/** Inline style for a shared winners' headline: wraps (long names may break), centred, inside the stage. */
export const sharedHeadline: CSSProperties = { whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 1640, marginInline: 'auto', textAlign: 'center' };
