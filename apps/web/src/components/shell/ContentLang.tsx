'use client';

import { useEffect } from 'react';
import { scriptLang } from '@/lib/content-lang';

const MARK = 'data-bb-lang';

/**
 * Language attributes for multilingual content (2026-12-13). Every card / answer element already has a
 * `dir`; this sets lang="ar" / lang="hy" on those elements from the script of their text (and removes it
 * again when the text changes back), so screen readers, :lang() rules and the browser's shaping get the
 * right language in all eight games. An explicit `lang` written by a component is never overridden.
 * Mounted once per page; it only touches elements that carry `dir` (not <html>).
 */
export function ContentLang() {
  useEffect(() => {
    const root = document.body;
    const tag = (el: Element) => {
      if (el === document.documentElement) return;
      if (el.hasAttribute('lang') && !el.hasAttribute(MARK)) return;
      const lang = scriptLang(el.getAttribute('dir'), el.textContent);
      if (lang) {
        if (el.getAttribute('lang') !== lang) el.setAttribute('lang', lang);
        if (!el.hasAttribute(MARK)) el.setAttribute(MARK, '');
      } else if (el.hasAttribute(MARK)) {
        el.removeAttribute('lang');
        el.removeAttribute(MARK);
      }
    };
    const scan = (node: Element) => {
      if (node.hasAttribute('dir')) tag(node);
      node.querySelectorAll('[dir]').forEach(tag);
    };
    scan(root);
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target.nodeType === Node.ELEMENT_NODE ? (r.target as Element) : r.target.parentElement;
        const host = el?.closest('[dir]');
        if (host) tag(host);
        if (r.type === 'childList') r.addedNodes.forEach((n) => n.nodeType === Node.ELEMENT_NODE && scan(n as Element));
      }
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['dir'] });
    return () => observer.disconnect();
  }, []);
  return null;
}
