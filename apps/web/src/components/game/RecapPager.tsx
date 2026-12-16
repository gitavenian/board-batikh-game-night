'use client';

import { Fragment, useEffect, useState, type ReactNode } from 'react';
import styles from './game.module.css';

/**
 * Winner-screen recap of every won round (owner 2026-12-10: never silently omit a winning round).
 * Shows `perPage` items at a time; when there are more, ‹ › buttons (and the ← → keys) on the laptop /
 * projector page through them — no automatic advance (same Next-only principle as the end-night show).
 * The projector is a single laptop page, so the page index is local display state.
 */
export function RecapPager<T>({
  items,
  perPage,
  render,
  className,
  pagerClassName,
  stackClassName,
  noun = 'Rounds',
}: {
  items: readonly T[];
  perPage: number;
  render: (pageItems: readonly T[], offset: number) => ReactNode;
  className?: string;
  pagerClassName?: string;
  /** HM-UI-09: cards of varying height → wrap cards + pager in this (positioned) column, the pager directly under the cards */
  stackClassName?: string;
  noun?: string;
}) {
  const pages = Math.max(1, Math.ceil(items.length / perPage));
  const [page, setPage] = useState(0);
  const current = Math.min(page, pages - 1);
  useEffect(() => {
    if (pages < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setPage((p) => Math.min(pages - 1, p + 1));
      if (e.key === 'ArrowLeft') setPage((p) => Math.max(0, p - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pages]);
  const offset = current * perPage;
  const slice = items.slice(offset, offset + perPage);
  const Wrap = stackClassName ? 'div' : Fragment;
  return (
    <Wrap {...(stackClassName ? { className: stackClassName } : {})}>
      <div className={className} key={current}>
        {render(slice, offset)}
      </div>
      {pages > 1 ? (
        <div className={`${styles.recapPager} ${stackClassName ? styles.recapPagerInline : (pagerClassName ?? styles.recapPagerDefault)}`} data-testid="recap-pager">
          <button type="button" className={styles.recapBtn} onClick={() => setPage(current - 1)} disabled={current === 0} aria-label="Previous rounds">
            ‹
          </button>
          <span className={styles.recapLabel}>
            {slice.length === 1 ? `${noun.replace(/s$/, '')} ${offset + 1}` : `${noun} ${offset + 1}–${offset + slice.length}`} of {items.length}
          </span>
          <button type="button" className={styles.recapBtn} onClick={() => setPage(current + 1)} disabled={current >= pages - 1} aria-label="More rounds">
            ›
          </button>
        </div>
      ) : null}
    </Wrap>
  );
}
