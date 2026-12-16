import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { goKey } from '../src/components/game/goKey';

/** SYS-UI-03 (owner 2026-12-16): the phone keyboard's Go = the field's visible submit button. */
describe('SYS-UI-03 keyboard Go', () => {
  const key = (over: Partial<{ key: string; isComposing: boolean; shiftKey: boolean }> = {}) => {
    let prevented = false;
    const e = { key: over.key ?? 'Enter', nativeEvent: { isComposing: over.isComposing ?? false }, shiftKey: over.shiftKey ?? false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: () => (prevented = true) };
    return { e: e as never, prevented: () => prevented };
  };
  const button = (disabled: boolean) => {
    let clicks = 0;
    return { ref: { current: { disabled, click: () => clicks++ } as unknown as HTMLButtonElement }, clicks: () => clicks };
  };

  it('Go presses the enabled submit button once (its own validation / one-tap guard decide the rest)', () => {
    const b = button(false);
    const k = key();
    goKey(k.e, b.ref);
    expect(b.clicks()).toBe(1);
    expect(k.prevented()).toBe(true);
  });
  it('a disabled button (empty, too short, paused, already sent) → nothing happens', () => {
    const b = button(true);
    goKey(key().e, b.ref);
    expect(b.clicks()).toBe(0);
  });
  it('IME composition (Arabic / Armenian keyboards), Shift+Enter and other keys never submit', () => {
    const b = button(false);
    goKey(key({ isComposing: true }).e, b.ref);
    goKey(key({ shiftKey: true }).e, b.ref);
    goKey(key({ key: 'a' }).e, b.ref);
    expect(b.clicks()).toBe(0);
  });

  // Audit: every single-line text field on the phone screens is either wired to its visible button or exempt (reason).
  const root = join(__dirname, '../src/components');
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/Phone\w*\.tsx$|PhoneScreens\.tsx$|PhoneSettings\.tsx$|TeamBoard\.tsx$/.test(n)) files.push(p);
    }
  };
  walk(root);
  const EXEMPT: Record<string, string> = {
    'Team ${i + 1': 'Wavelength team names: no submit button (saved live)',
    'hidden-name': 'player search: results update live, no submit button',
    'np-en|np-ar|np-hy|rn-en|rn-ar|rn-hy': 'inside a <form onSubmit>: the browser already submits on Go',
  };
  it('every single-line writing field in all eight games uses Go = its submit button (or is exempt with a reason)', () => {
    const missing: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      const tags = src.match(/<input\b[\s\S]*?\/>/g) ?? [];
      for (const t of tags) {
        if (/type="(range|checkbox|radio|file|hidden)"/.test(t)) continue;
        if (t.includes('goKey(')) continue;
        const id = /id="([^"]+)"/.exec(t)?.[1] ?? /aria-label=\{?`?"?([^"`}]+)/.exec(t)?.[1] ?? '';
        const exempt = Object.keys(EXEMPT).some((k) => k.split('|').some((x) => id.includes(x)));
        if (!exempt) missing.push(`${f.split(/[\\/]components[\\/]/)[1]}: ${id || t.slice(0, 60)}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
