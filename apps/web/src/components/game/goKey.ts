import type { KeyboardEvent, RefObject } from 'react';

/**
 * SYS-UI-03 (owner 2026-12-16): the phone keyboard's Go / Enter in a single-line writing field does exactly what the
 * field's visible submit button does — it presses THAT button, so its validation, limits, permission, paused state
 * and the one-tap duplicate guard (useOnce) all still apply; a disabled button means nothing happens. Multiline
 * fields (textarea) keep their normal Enter. IME composition (Arabic / Armenian keyboards) is never interrupted.
 * Use in the handler: onKeyDown={(e) => goKey(e, buttonRef)}.
 */
export function goKey(e: KeyboardEvent<HTMLInputElement>, button: RefObject<HTMLButtonElement | null>) {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  const b = button.current;
  if (b && !b.disabled) b.click();
}
