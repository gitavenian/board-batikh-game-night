'use client';

import s from './quiplash.module.css';

/**
 * Quiplash · art (ux-ui.md "Quiplash", boards screens/quip/*): a purple/blue game-show stage — three spotlight
 * beams, a Christmas garland with coloured baubles along the top, marquee bulbs down both sides and along the
 * bottom, a curved glossy stage floor. Decorative only, behind content; motion stops under reduced motion.
 */
export const QUIP = { yellow: '#FFD23F', cyan: '#2EE6D6', pink: '#FF4FA3', ink: '#1d1240' } as const;
const BAUBLES = ['#e63946', QUIP.yellow, QUIP.cyan, '#ffffff', QUIP.pink];

function Garland({ count }: { count: number }) {
  return (
    <div className={s.garland} aria-hidden="true">
      <svg className={s.garlandWire} viewBox="0 0 1000 40" preserveAspectRatio="none">
        <path d="M0 10 Q31 26 62 10 T125 10 T187 10 T250 10 T312 10 T375 10 T437 10 T500 10 T562 10 T625 10 T687 10 T750 10 T812 10 T875 10 T937 10 T1000 10" fill="none" stroke="#1f7a3a" strokeWidth="7" />
      </svg>
      {Array.from({ length: count }, (_, i) => (
        <i key={i} className={s.bauble} style={{ left: `${(i + 0.5) * (100 / count)}%`, background: BAUBLES[i % BAUBLES.length], animationDelay: `${(i % 4) * 0.4}s` }} />
      ))}
    </div>
  );
}

function Bulbs({ side, count }: { side: 'left' | 'right' | 'bottom'; count: number }) {
  return (
    <div className={`${s.bulbs} ${s[`bulbs_${side}`]}`} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <i key={i} className={s.mbulb} style={{ background: side === 'left' ? QUIP.yellow : i % 2 ? QUIP.pink : '#fff', animationDelay: `${(i % 3) * 0.35}s` }} />
      ))}
    </div>
  );
}

export function QuipBackdrop({ variant }: { variant: 'projector' | 'phone' }) {
  const phone = variant === 'phone';
  return (
    <div className={`${s.backdrop} ${phone ? s.backdropPhone : ''}`} aria-hidden="true">
      <div className={s.beam} style={{ left: '14%', ['--beam' as string]: 'rgba(255, 220, 200, 0.22)' }} />
      <div className={s.beam} style={{ left: '46%', ['--beam' as string]: 'rgba(120, 170, 255, 0.28)', animationDelay: '-3s' }} />
      <div className={s.beam} style={{ left: '78%', ['--beam' as string]: 'rgba(255, 120, 220, 0.22)', animationDelay: '-6s' }} />
      <div className={s.floor} />
      <Garland count={phone ? 7 : 17} />
      <Bulbs side="left" count={phone ? 12 : 11} />
      <Bulbs side="right" count={phone ? 12 : 11} />
      {phone ? null : <Bulbs side="bottom" count={20} />}
    </div>
  );
}

/** The two-speech-bubble "VS" sticker mark used on the winner screens. */
export function QuipMark({ size = 46 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path d="M4 10a6 6 0 0 1 6-6h16a6 6 0 0 1 6 6v9a6 6 0 0 1-6 6H14l-6 5v-5.4A6 6 0 0 1 4 19z" fill={QUIP.cyan} stroke={QUIP.ink} strokeWidth="2.5" />
      <path d="M44 24a6 6 0 0 0-6-6H24a6 6 0 0 0-6 6v8a6 6 0 0 0 6 6h10l6 5v-5.3a6 6 0 0 0 4-5.7z" fill={QUIP.pink} stroke={QUIP.ink} strokeWidth="2.5" />
      <text x="24" y="27" textAnchor="middle" fontSize="11" fontWeight="900" fill={QUIP.ink} fontFamily="var(--font-quip), Rubik, sans-serif">
        VS
      </text>
    </svg>
  );
}
