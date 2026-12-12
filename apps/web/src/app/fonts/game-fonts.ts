import localFont from 'next/font/local';

/**
 * Game title fonts for the menu tiles (each tile = the game's name in its own style, ux-ui.md
 * 2026-12-05). Local OFL files from the approved mockup package (licences next to the files).
 * Impact / Helvetica are not shipped (not free): Anton / Inter Tight stand in, as FONTS.md says.
 */

export const alfaSlabOne = localFont({ src: [{ path: './games/alfa-slab-one-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-eay', display: 'swap' });
/** Enough About You: typewriter (typed case-file text) + marker (polaroid names, sticky notes) — Apache-2.0. */
export const specialElite = localFont({ src: [{ path: './games/special-elite-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-typewriter', display: 'swap' });
export const permanentMarker = localFont({ src: [{ path: './games/permanent-marker-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-marker', display: 'swap' });
export const anton = localFont({ src: [{ path: './games/anton-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-anton', display: 'swap' });
export const archivoBlack = localFont({ src: [{ path: './games/archivo-black-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-herd', display: 'swap' });
export const bowlbyOne = localFont({ src: [{ path: './games/bowlby-one-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-fishy', display: 'swap' });
export const righteous = localFont({ src: [{ path: './games/righteous-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-wave', display: 'swap' });
/** What Do You Meme: retro pixel font for window title bars and the taskbar (mockup FONTS.md). */
export const vt323 = localFont({ src: [{ path: './games/vt323-latin-400-normal.woff2', weight: '400', style: 'normal' }], variable: '--font-pixel', display: 'swap' });
export const rubik = localFont({ src: [{ path: './games/rubik-latin-900-normal.woff2', weight: '900', style: 'normal' }], variable: '--font-quip', display: 'swap' });
/** CAH: the whole game uses Inter Tight (Helvetica stand-in) — 700 body, 800 cards, 900 titles. */
export const interTight = localFont({
  src: [
    { path: './games/inter-tight-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { path: './games/inter-tight-latin-800-normal.woff2', weight: '800', style: 'normal' },
    { path: './games/inter-tight-latin-900-normal.woff2', weight: '900', style: 'normal' },
  ],
  variable: '--font-cah',
  display: 'swap',
});


export const gameFontVariables = [alfaSlabOne, specialElite, permanentMarker, anton, archivoBlack, bowlbyOne, righteous, rubik, interTight, vt323].map((f) => f.variable).join(' ');
