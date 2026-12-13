import localFont from 'next/font/local';

/**
 * Game title fonts for the menu tiles (each tile = the game's name in its own style, ux-ui.md
 * 2026-12-05). Local OFL files from the approved mockup package (licences next to the files).
 * Impact / Helvetica are not shipped (not free): Anton / Inter Tight stand in, as FONTS.md says.
 */

export const alfaSlabOne = localFont({ src: [{ path: './games/alfa-slab-one-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-eay-face', display: 'swap' });
/** Enough About You: typewriter (typed case-file text) + marker (polaroid names, sticky notes) — Apache-2.0. */
export const specialElite = localFont({ src: [{ path: './games/special-elite-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-typewriter-face', display: 'swap' });
export const permanentMarker = localFont({ src: [{ path: './games/permanent-marker-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-marker-face', display: 'swap' });
export const anton = localFont({ src: [{ path: './games/anton-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-anton-face', display: 'swap' });
export const archivoBlack = localFont({ src: [{ path: './games/archivo-black-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-herd-face', display: 'swap' });
export const bowlbyOne = localFont({ src: [{ path: './games/bowlby-one-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-fishy-face', display: 'swap' });
export const righteous = localFont({ src: [{ path: './games/righteous-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-wave-face', display: 'swap' });
/** What Do You Meme: retro pixel font for window title bars and the taskbar (mockup FONTS.md). */
export const vt323 = localFont({ src: [{ path: './games/vt323-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-pixel-face', display: 'swap' });
export const rubik = localFont({ src: [{ path: './games/rubik-latin-900-normal.woff2', weight: '900', style: 'normal' }], variable: '--font-quip-face', display: 'swap' });
/** CAH: the whole game uses Inter Tight (Helvetica stand-in) — 700 body, 800 cards, 900 titles. */
export const interTight = localFont({
  src: [
    { path: './games/inter-tight-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { path: './games/inter-tight-latin-800-normal.woff2', weight: '800', style: 'normal' },
    { path: './games/inter-tight-latin-900-normal.woff2', weight: '900', style: 'normal' },
  ],
  variable: '--font-cah-face',
  display: 'swap',
});

/**
 * Script fonts (ux-ui.md: Arabic titles = Lalezar, Arabic cards/body = Noto Kufi Arabic — decided
 * 2026-12-02; Armenian = Noto Sans Armenian — owner 2026-12-13). Official Google Fonts files (SIL OFL 1.1,
 * licences next to the files), subset to their own script and stored as local WOFF2: no CDN.
 * Each face is limited by unicode-range and listed FIRST in every font stack (globals.css), so Arabic and
 * Armenian letters come from these fonts while Latin text keeps each game's own font. No Arial fallback
 * face (adjustFontFallback: false): on Windows, Arial has Arabic glyphs and would otherwise win.
 * Not preloaded: a phone only downloads them when Arabic / Armenian text is actually shown.
 */
// unicode-range: Arabic = U+0600-06FF, U+0750-077F, U+0870-08FF, U+FB50-FDFF, U+FE70-FEFC, U+200C-200F · Armenian = U+0531-058F, U+FB13-FB17 (next/font needs literal values)
export const lalezar = localFont({
  src: [{ path: './lalezar-arabic-400-normal.woff2', weight: '400', style: 'normal' }],
  variable: '--font-ar-title-face',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0600-06FF, U+0750-077F, U+0870-08FF, U+FB50-FDFF, U+FE70-FEFC, U+200C-200F' }],
});
export const notoKufiArabic = localFont({
  src: [{ path: './noto-kufi-arabic-arabic-wght-normal.woff2', weight: '100 900', style: 'normal' }],
  variable: '--font-ar-body-face',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0600-06FF, U+0750-077F, U+0870-08FF, U+FB50-FDFF, U+FE70-FEFC, U+200C-200F' }],
});
export const notoSansArmenian = localFont({
  src: [{ path: './noto-sans-armenian-armenian-wght-normal.woff2', weight: '100 900', style: 'normal' }],
  variable: '--font-hy-face',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: 'unicode-range', value: 'U+0531-058F, U+FB13-FB17' }],
});

export const gameFontVariables = [alfaSlabOne, specialElite, permanentMarker, anton, archivoBlack, bowlbyOne, righteous, rubik, interTight, vt323, lalezar, notoKufiArabic, notoSansArmenian].map((f) => f.variable).join(' ');
