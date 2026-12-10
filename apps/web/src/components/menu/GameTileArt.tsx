import type { CSSProperties } from 'react';

/**
 * The 8 approved menu tile artworks (ux-ui.md 2026-12-05: each game's name drawn in that game's
 * own style with a piece of the game; screens/menu/Menu.html). Rebuilt from the board's CSS; every
 * size is relative to the art box width (container query units), so the same art works on the
 * projector (368 px wide) and on phones.
 */
const u = (px: number) => `${(px / 3.68).toFixed(2)}cqw`;

const box: CSSProperties = { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', boxSizing: 'border-box', padding: u(14) };

const ART: Record<string, { box: CSSProperties; text: CSSProperties; label: string }> = {
  cah: {
    box: { ...box, background: '#000', justifyContent: 'flex-start', alignItems: 'flex-start', textAlign: 'left', padding: `${u(18)} ${u(22)}` },
    text: { fontFamily: 'var(--font-cah), "Helvetica Neue", Helvetica, Arial, sans-serif', fontWeight: 900, fontSize: u(40), lineHeight: 1.02, letterSpacing: '-.02em', color: '#fff' },
    label: 'Cards Against Humanity.',
  },
  eay: {
    box: { ...box, backgroundColor: '#B5854F', backgroundImage: `radial-gradient(rgba(70,40,15,.35) ${u(1.2)}, transparent ${u(1.6)})`, backgroundSize: `${u(9)} ${u(9)}` },
    text: {
      display: 'block',
      padding: `${u(26)} ${u(20)} ${u(14)}`,
      backgroundColor: '#FBF8EF',
      backgroundImage: `linear-gradient(#E9A0A0,#E9A0A0), repeating-linear-gradient(#FBF8EF 0 ${u(22)}, #B9CCE6 ${u(22)} ${u(23)})`,
      backgroundSize: `100% ${u(2)}, 100% 100%`,
      backgroundRepeat: 'no-repeat, repeat',
      backgroundPosition: `0 ${u(20)}, 0 ${u(4)}`,
      boxShadow: `0 ${u(6)} ${u(10)} rgba(40,20,5,.5)`,
      transform: 'rotate(-3deg)',
      fontFamily: 'var(--font-eay), Georgia, serif',
      fontSize: u(34),
      lineHeight: 1.05,
      color: '#2B2118',
      borderTop: `${u(10)} solid #C8102E`,
    },
    label: 'Enough About You',
  },
  meme: {
    box: {
      ...box,
      alignItems: 'flex-end',
      paddingBottom: u(16),
      background: `linear-gradient(#1F2A5C,#1F2A5C) top/100% ${u(22)} no-repeat, radial-gradient(circle at 74% 40%, #FFC94A 0 ${u(16)}, transparent ${u(17)}), linear-gradient(#8CC8FF 0 64%, #38D17A 64%)`,
      boxShadow: `inset 0 0 0 ${u(7)} #fff, inset 0 0 0 ${u(10)} #1F2A5C`,
    },
    text: { fontFamily: 'Impact, var(--font-anton), "Arial Black", sans-serif', fontSize: u(40), lineHeight: 1, textTransform: 'uppercase', color: '#fff', WebkitTextStroke: `${u(6)} #000`, paintOrder: 'stroke fill', letterSpacing: '.01em' },
    label: 'What Do You Meme',
  },
  quiplash: {
    box: {
      ...box,
      background: `radial-gradient(circle, #FFD23F 0 ${u(3)}, transparent ${u(4)}) 0 ${u(4)}/${u(20)} ${u(12)} repeat-x, radial-gradient(circle, #FFD23F 0 ${u(3)}, transparent ${u(4)}) 0 100%/${u(20)} ${u(12)} repeat-x, conic-gradient(from 160deg at 25% 0, transparent 0 8deg, rgba(255,255,255,.22) 8deg 26deg, transparent 26deg), conic-gradient(from 175deg at 75% 0, transparent 0 6deg, rgba(46,230,214,.25) 6deg 24deg, transparent 24deg), radial-gradient(ellipse at 50% 120%, #7A2FD0 0%, #4B1C9A 45%, #1A0B3D 100%)`,
    },
    text: { fontFamily: 'var(--font-quip), system-ui, sans-serif', fontWeight: 900, fontSize: u(54), lineHeight: 1, color: '#FFD23F', WebkitTextStroke: `${u(5)} #1A0B3D`, paintOrder: 'stroke fill', textShadow: `0 ${u(7)} 0 #FF4FA3`, transform: 'rotate(-3deg)' },
    label: 'QUIPLASH!',
  },
  herd: {
    box: { ...box, backgroundColor: '#FDFDFB', backgroundImage: 'radial-gradient(circle at 6% 10%, #151515 0 13%, transparent 13.5%), radial-gradient(circle at 96% 92%, #151515 0 15%, transparent 15.5%), radial-gradient(circle at 92% 6%, #F27BAE 0 8%, transparent 8.5%)' },
    text: { fontFamily: 'var(--font-herd), "Arial Black", sans-serif', fontSize: u(46), lineHeight: 0.95, textTransform: 'uppercase', color: '#151515', WebkitTextStroke: `${u(8)} #FDFDFB`, paintOrder: 'stroke fill' },
    label: 'Herd Mentality',
  },
  fishy: {
    box: { ...box, backgroundColor: '#F6EEDC', backgroundImage: `radial-gradient(circle at 50% 100%, transparent ${u(9)}, #EC6F62 ${u(10)} ${u(12)}, #F4B3A6 ${u(12)} ${u(16)}, transparent ${u(17)})`, backgroundSize: `${u(26)} ${u(15)}` },
    text: { padding: `${u(8)} ${u(16)}`, background: '#F6EEDC', border: `${u(4)} solid #24324F`, borderRadius: u(40), boxShadow: `0 ${u(5)} 0 #3E9FC6`, fontFamily: 'var(--font-fishy), "Arial Black", sans-serif', fontSize: u(38), lineHeight: 1, textTransform: 'uppercase', color: '#24324F' },
    label: 'Sounds Fishy',
  },
  wavelength: {
    box: {
      ...box,
      alignItems: 'flex-start',
      paddingTop: u(14),
      background: `linear-gradient(90deg, #8ED1C6 0 12.5%, #F4ECDC 12.5% 25%, #EE7B30 25% 37.5%, #F2B3B3 37.5% 50%, #8E80AB 50% 62.5%, #2E7D4F 62.5% 75%, #E23B3B 75% 87.5%, #F2B33D 87.5%) bottom/${u(160)} ${u(12)} repeat-x, radial-gradient(circle at 50% 88%, #E23B3B 0 ${u(9)}, transparent ${u(10)}), radial-gradient(circle at 50% 92%, transparent 0 ${u(78)}, #F4ECDC ${u(78)} ${u(86)}, transparent ${u(87)}), radial-gradient(circle at 50% 92%, transparent 0 ${u(78)}, #1A6687 ${u(78)}), conic-gradient(from -90deg at 50% 92%, #F4ECDC 0 58deg, #F2B33D 58deg 70deg, #EE7B30 70deg 82deg, #3E9FC6 82deg 98deg, #EE7B30 98deg 110deg, #F2B33D 110deg 122deg, #F4ECDC 122deg 180deg, #1A6687 180deg)`,
    },
    text: { fontFamily: 'var(--font-wave), "Arial Black", sans-serif', fontSize: u(50), lineHeight: 1, color: '#F4ECDC', textShadow: `0 ${u(4)} 0 #14243A` },
    label: 'Wavelength',
  },
  hues: {
    box: {
      ...box,
      background: `repeating-linear-gradient(90deg, rgba(0,0,0,.55) 0 1px, transparent 1px ${u(16)}), repeating-linear-gradient(0deg, rgba(0,0,0,.55) 0 1px, transparent 1px ${u(16)}), linear-gradient(rgba(0,0,0,.45), transparent 45%, rgba(255,255,255,.25)), linear-gradient(90deg, #C42D44, #EE7B30, #E1D32E, #41932C, #19A4B2, #4A9DDD, #70369E, #CB48A8)`,
    },
    text: { padding: `${u(10)} ${u(18)}`, background: '#141414', border: `${u(3)} solid #fff`, fontFamily: 'var(--font-anton), Impact, sans-serif', fontSize: u(44), lineHeight: 1, textTransform: 'uppercase', color: '#fff', letterSpacing: '.02em' },
    label: 'Hues and Cues',
  },
};

/**
 * MENU ARTWORK (owner's final artwork, integrated 2026-12-10). Each game's image is its own file in
 * apps/web/public/images/games/<key>.webp (16:9, ~1280×720 WebP, served locally → works offline; the
 * folder is git-ignored like the brand artwork). To replace one, drop a new file with the same name.
 * The artwork carries the game's own title, so nothing is written over it; the tile caption below stays.
 * Menu tiles only — never a gameplay background and never on the neutral connection-check pages.
 * A game without an entry falls back to the temporary CSS art above.
 */
export const TILE_IMAGES: Partial<Record<string, string>> = {
  herd: '/images/games/herd.webp',
  cah: '/images/games/cah.webp',
  meme: '/images/games/meme.webp',
  fishy: '/images/games/fishy.webp',
  eay: '/images/games/eay.webp',
  quiplash: '/images/games/quiplash.webp',
  hues: '/images/games/hues.webp',
  wavelength: '/images/games/wavelength.webp',
};

export function GameTileArt({ gameKey }: { gameKey: string }) {
  const image = TILE_IMAGES[gameKey];
  if (image) {
    // eslint-disable-next-line @next/next/no-img-element -- local static artwork
    return <img src={image} alt="" aria-hidden="true" draggable={false} decoding="async" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />;
  }
  const art = ART[gameKey];
  if (!art) return null;
  return (
    <span style={art.box} aria-hidden="true">
      <span style={art.text}>{art.label}</span>
    </span>
  );
}
