'use client';

import { useEffect, useRef } from 'react';

/** Open modals, innermost last: only the top one reacts to Escape / Tab. */
const stack: object[] = [];

/**
 * Page scroll lock shared by ALL open modals (reference-counted). The page's own overflow is saved when the
 * FIRST modal opens and restored when the LAST one closes — whatever order they close in. (Each modal used to
 * save/restore on its own, so a drawer closing before the dialog stacked on it — e.g. /admin "Delete player":
 * the drawer closes on success while the result dialog stays — left the page stuck on overflow:hidden. ADM-02.)
 */
let locks = 0;
let savedOverflow: { html: string; body: string } | null = null;
function lockScroll() {
  if (locks++ === 0) {
    const html = document.documentElement;
    savedOverflow = { html: html.style.overflow, body: document.body.style.overflow };
    html.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
}
function unlockScroll() {
  locks = Math.max(0, locks - 1);
  if (locks === 0 && savedOverflow) {
    document.documentElement.style.overflow = savedOverflow.html;
    document.body.style.overflow = savedOverflow.body;
    savedOverflow = null;
  }
}

const FOCUSABLE ='button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Real confirmation modals only (not notifications or non-blocking approval cards):
 *  - locks the page behind it from scrolling while open (restored exactly when the last modal closes);
 *  - moves focus into the modal (an [autofocus] element first), keeps Tab inside it, and gives focus
 *    back to whatever had it before;
 *  - Escape calls `onEscape` (the safe choice: close / keep).
 * The modal's own content stays scrollable (see the CSS max-height + overflow on each modal).
 */
export function useModal<T extends HTMLElement>(onEscape?: () => void) {
  const ref = useRef<T | null>(null);
  const escape = useRef(onEscape);
  useEffect(() => {
    escape.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    const root = ref.current;
    const token = {};
    stack.push(token);
    const before = document.activeElement as HTMLElement | null;
    lockScroll();

    const focusables = () => (root ? [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement) : []);
    if (root && !root.contains(document.activeElement)) (root.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? focusables()[0] ?? root).focus();

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== token) return; // a modal opened on top of this one handles it
      if (e.key === 'Escape' && escape.current) {
        e.preventDefault();
        escape.current();
        return;
      }
      if (e.key !== 'Tab' || !root) return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const wasTop = stack[stack.length - 1] === token;
      stack.splice(stack.indexOf(token), 1);
      unlockScroll();
      // a modal closing UNDER another one (out of order) must not pull focus out of the one still open
      if (wasTop && before && document.contains(before)) before.focus();
    };
  }, []);

  return ref;
}
