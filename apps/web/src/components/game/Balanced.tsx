'use client';

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';

/**
 * Projector composition balance (owner correction 2026-12-13, ALL eight games; projector/laptop only — never phones).
 *
 * Projector screens are laid out on the 1920×1080 stage with absolute positions. Many compositions sat too high and
 * left a large empty band below. <Balanced> measures the screen's MAIN composition — its direct children, except
 * ANCHORED ones (timers, footer instructions, taskbars, desktop icons, corner badges: `data-anchor` or a class named
 * timer / hint / taskbar / desktop / anchor) — and moves that group (CSS `translate`, so entrance animations on
 * `transform` keep working) so it sits vertically centred in the safe band:
 *   top    = `top` (default 70 — under the garland / lights),
 *   bottom = just above the highest bottom-anchored element (footer hint), else 1080 − `bottom`
 *            (corner notes, `data-anchor="corner"`, sit beside the composition and are ignored here).
 * A composition taller than the band is aligned to the top of the band instead (never pushed off-screen).
 * Measurement uses layout boxes (offsetTop / offsetHeight in unscaled stage pixels), so the stage's scale-to-fit and
 * running animations do not disturb it; it re-measures when the content changes (new text, images loading).
 */
/** Class names end with `_<name>` in dev (`game-module__hash__hint`) and production (`hash_hint`) builds. */
const ANCHOR = /(?:^|_)(timer|timerWarn|hint|hintLeft|hintRight|lateHint|footer|taskbar|desktop|desktopIcons|anchor|cornerBadge)$/;

function isAnchor(el: HTMLElement): boolean {
  if (el.dataset.anchor !== undefined) return true;
  if (getComputedStyle(el).position === 'fixed') return true;
  return String(el.className).split(/\s+/).some((c) => ANCHOR.test(c));
}

/** The default band (stage px) — exported so a screen that fits its own content to the band uses the same numbers. */
export const BALANCE_BAND = { top: 70, bottom: 40, gap: 28 } as const;

export function Balanced({ children, className, style, top = BALANCE_BAND.top, bottom = BALANCE_BAND.bottom, gap = BALANCE_BAND.gap, stage = 1080 }: { children: ReactNode; className?: string; style?: CSSProperties; top?: number; bottom?: number; gap?: number; stage?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const kids = [...root.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
      // full-stage layers (QUIPLASH! takeover, in-layer backdrops) are never moved
      const main = kids.filter((k) => !isAnchor(k) && k.offsetHeight > 0 && k.offsetHeight < stage * 0.9);
      if (!main.length) {
        for (const k of kids) k.style.translate = '';
        return;
      }
      let minY = Infinity;
      let maxY = -Infinity;
      for (const k of main) {
        // layout box + any absolutely positioned descendants that stick out (e.g. pinned polaroids, badges)
        let t = k.offsetTop;
        let b = k.offsetTop + k.offsetHeight;
        for (const d of k.querySelectorAll('*')) {
          // HTML boxes only (SVG children have no offset box; their HTML container already covers them)
          if (!(d instanceof HTMLElement) || d.offsetHeight === 0) continue;
          // layout offset of d inside the balanced root (ignores transforms → in-flight animations don't count)
          let y = 0;
          let n: HTMLElement | null = d;
          while (n && n !== root) {
            y += n.offsetTop;
            n = n.offsetParent as HTMLElement | null;
          }
          if (n !== root) continue;
          t = Math.min(t, y);
          b = Math.max(b, y + d.offsetHeight);
        }
        minY = Math.min(minY, t);
        maxY = Math.max(maxY, b);
      }
      // the band ends above the highest bottom-anchored element (footer instructions)
      let bandBottom = stage - bottom;
      for (const k of kids) {
        // data-anchor="corner": a corner note beside the composition (Herd merge instruction) — never shapes the band
        if (!isAnchor(k) || k.offsetHeight === 0 || k.dataset.anchor === 'corner') continue;
        if (k.offsetTop > stage / 2) bandBottom = Math.min(bandBottom, k.offsetTop - gap);
      }
      const height = maxY - minY;
      const band = bandBottom - top;
      const targetTop = height >= band ? top : top + (band - height) / 2;
      const dy = Math.round(targetTop - minY);
      if (!Number.isFinite(dy)) return;
      // layout offsets ignore `translate`, so the group is moved in place — no reset frame (no flicker on updates)
      for (const k of kids) k.style.translate = main.includes(k) && dy ? `0 ${dy}px` : '';
      root.dataset.balanceDy = String(dy);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    // reset to the natural layout before every measurement pass
    const reset = () => schedule();
    reset();
    const mo = new MutationObserver((list) => {
      if (list.some((m) => m.type === 'childList' || m.type === 'characterData')) reset();
    });
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    const ro = new ResizeObserver(schedule);
    for (const c of root.children) ro.observe(c);
    root.addEventListener('load', schedule, true); // images
    return () => {
      if (frame) cancelAnimationFrame(frame);
      mo.disconnect();
      ro.disconnect();
      root.removeEventListener('load', schedule, true);
    };
  }, [top, bottom, gap, stage]);
  return (
    <div ref={ref} className={className} style={style}>
      {children}
    </div>
  );
}
