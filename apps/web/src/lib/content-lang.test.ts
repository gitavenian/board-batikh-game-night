import { describe, expect, it } from 'vitest';
import { scriptLang } from './content-lang';

describe('scriptLang (2026-12-13)', () => {
  it('Arabic content, including a Latin name inside it', () => {
    expect(scriptLang('rtl', 'سؤال اصطناعي عن \u2068Tester Alpha\u2069 رقم 12؟')).toBe('ar');
    expect(scriptLang('auto', 'جواب')).toBe('ar');
  });
  it('Western Armenian (classical orthography letters and ligature և)', () => {
    expect(scriptLang('ltr', 'Փորձնական հարց եւ պատասխան և Tester 2։')).toBe('hy');
    expect(scriptLang('auto', 'ﬓ')).toBe('hy');
  });
  it('English stays unmarked; mostly-Latin text with one foreign word stays unmarked', () => {
    expect(scriptLang('ltr', 'Synthetic question 1?')).toBeUndefined();
    expect(scriptLang('auto', 'A very long English sentence with one Ա')).toBeUndefined();
    expect(scriptLang('ltr', '')).toBeUndefined();
  });
});
