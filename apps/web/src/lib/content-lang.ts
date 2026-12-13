/**
 * Content language from the text's script (2026-12-13). Cards and answers already carry `dir`
 * (rtl / ltr / auto) from the server or the player's input; Armenian is left-to-right, so the script
 * decides: Arabic letters in a right-to-left (or Arabic-majority) element → 'ar'; Armenian-majority → 'hy'
 * (Western Armenian, classical orthography — the same Unicode letters). Anything else stays English.
 */
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/gu;
const ARMENIAN = /[Ա-֏ﬓ-ﬗ]/gu;
const LATIN = /[A-Za-zÀ-ɏ]/gu;

const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;

export function scriptLang(dir: string | null | undefined, text: string | null | undefined): 'ar' | 'hy' | undefined {
  if (!text) return undefined;
  const ar = count(text, ARABIC);
  const hy = count(text, ARMENIAN);
  const latin = count(text, LATIN);
  if (ar > 0 && (dir === 'rtl' || ar >= latin) && ar >= hy) return 'ar';
  if (hy > 0 && hy >= latin) return 'hy';
  return undefined;
}
