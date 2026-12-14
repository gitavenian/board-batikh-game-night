import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import s from './herd.module.css';

/**
 * Herd Mentality artwork — the approved boards' own SVG shapes (screens/herd/*.html, Dec 7 handoff):
 * black/pink cow-spot blobs, pastel snow, the peeking cow on question cards, cow tokens, and the pink
 * cow with the Santa hat on the top-right of its head (ux-ui.md: hat brim overlaps the head, rotated 28°).
 */
const SPOT_A = 'M20 5 C 45 -8 80 6 88 30 C 98 58 80 92 52 95 C 24 98 2 78 4 52 C 6 30 2 14 20 5 Z';
const SPOT_B = 'M15 20 C 30 0 70 -4 90 18 C 104 36 92 70 70 84 C 46 100 12 92 4 66 C -2 46 4 30 15 20 Z';
const SPOT_C = 'M30 4 C 60 -2 96 16 94 46 C 92 76 66 100 38 92 C 12 86 -2 62 6 36 C 10 20 16 8 30 4 Z';

/** Projector spots: corner-anchored, sized in vmin (1080 px design height → 100vmin). */
const v = (px: number) => `${(px / 10.8).toFixed(2)}vmin`;
const VIEWPORT_SPOTS: [string, CSSProperties, string][] = [
  [SPOT_A, { left: v(-130), top: v(-120), width: v(330), height: v(260), transform: 'rotate(10deg)' }, '#151515'],
  [SPOT_B, { right: v(-120), top: v(-110), width: v(340), height: v(280), transform: 'rotate(-20deg)' }, '#151515'],
  [SPOT_C, { left: v(-130), bottom: v(-80), width: v(340), height: v(360), transform: 'rotate(15deg)' }, '#151515'],
  [SPOT_A, { right: v(-120), bottom: v(-60), width: v(360), height: v(320), transform: 'rotate(30deg)' }, '#151515'],
  [SPOT_B, { right: v(-20), top: '42%', width: v(150), height: v(130) }, '#F27BAE'],
  [SPOT_A, { left: v(-40), top: '44%', width: v(110), height: v(100), transform: 'rotate(20deg)' }, '#F27BAE'],
];
const PHONE_SPOTS: [string, CSSProperties, string][] = [
  [SPOT_A, { left: -60, top: -50, width: 130, height: 100, transform: 'rotate(10deg)' }, '#151515'],
  [SPOT_B, { right: -50, top: -40, width: 120, height: 100, transform: 'rotate(-20deg)' }, '#151515'],
  [SPOT_B, { right: -26, top: '42%', width: 60, height: 54 }, '#F27BAE'],
  [SPOT_C, { left: -60, bottom: -40, width: 140, height: 120, transform: 'rotate(15deg)' }, '#151515'],
];

/**
 * Cow-spot background + pastel snow (decorative; content always sits above it). Owner correction
 * 2026-12-09: drawn over the WHOLE window (projector) / the whole phone page — never a centred box
 * with the Christmas scene around it. Spots are anchored to the corners and sized from the short side,
 * so any window shape keeps them in the corners, clear of the centred content.
 */
export function HerdBackdrop({ variant = 'projector' }: { variant?: 'projector' | 'phone' }) {
  const phone = variant === 'phone';
  return (
    <div className={`${s.backdrop} ${phone ? s.backdropPhone : s.backdropViewport}`} aria-hidden="true">
      {(phone ? PHONE_SPOTS : VIEWPORT_SPOTS).map(([d, style, fill], i) => (
        <svg key={i} className={s.spot} style={style} viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={d} fill={fill} />
        </svg>
      ))}
      <div className={s.snow} />
    </div>
  );
}

/** Peeking cow face (question cards, cow tokens). */
export function CowFace({ size = 108, empty = false }: { size?: number; empty?: boolean }) {
  if (empty) return <span className={s.tokenEmpty} style={{ width: size, height: size }} aria-hidden="true" />;
  return (
    <svg width={size} height={size * 0.9} viewBox="0 0 100 90" aria-hidden="true">
      <ellipse cx="18" cy="26" rx="14" ry="8" fill="#fff" stroke="#151515" strokeWidth="4" transform="rotate(-20 18 26)" />
      <ellipse cx="82" cy="26" rx="14" ry="8" fill="#fff" stroke="#151515" strokeWidth="4" transform="rotate(20 82 26)" />
      <rect x="22" y="10" width="56" height="70" rx="26" fill="#fff" stroke="#151515" strokeWidth="4" />
      <path d="M24 30 C 30 12 50 10 52 22 C 54 34 34 40 24 30 Z" fill="#151515" />
      <circle cx="38" cy="44" r="7" fill="#151515" />
      <circle cx="62" cy="44" r="7" fill="#151515" />
      <circle cx="40" cy="42" r="2.4" fill="#fff" />
      <circle cx="64" cy="42" r="2.4" fill="#fff" />
      <ellipse cx="50" cy="68" rx="20" ry="11" fill="#F27BAE" stroke="#151515" strokeWidth="4" />
      <circle cx="43" cy="68" r="2.6" fill="#151515" />
      <circle cx="57" cy="68" r="2.6" fill="#151515" />
    </svg>
  );
}

/** The pink cow with its Santa hat (side view). */
export function PinkCow({ width = 190, className, style }: { width?: number; className?: string; style?: CSSProperties }) {
  return (
    <svg width={width} height={width * 0.75} viewBox="0 -16 160 120" style={{ overflow: 'visible', ...style }} className={className} role="img" aria-label="Pink cow">
      <path d="M22 46 C 10 46 6 58 8 70" stroke="#151515" strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d="M4 66 C 2 74 8 80 12 74 C 14 70 10 64 4 66 Z" fill="#D9568F" stroke="#151515" strokeWidth="3" />
      {[
        [28, 78, 22, '#F27BAE'],
        [44, 80, 20, '#D9568F'],
        [86, 80, 20, '#D9568F'],
        [102, 78, 22, '#F27BAE'],
      ].map(([x, y, h, f]) => (
        <g key={x}>
          <rect x={x} y={y} width="11" height={h} rx="3" fill={f as string} stroke="#151515" strokeWidth="3.5" />
          <rect x={x} y="94" width="11" height="7" rx="2" fill="#151515" />
        </g>
      ))}
      <path d="M20 52 C 20 36 34 32 60 32 L 96 32 C 116 32 124 40 124 56 C 124 74 112 84 92 84 L 46 84 C 28 84 20 72 20 52 Z" fill="#F27BAE" stroke="#151515" strokeWidth="4" />
      <path d="M40 38 C 52 34 60 44 54 54 C 48 62 34 58 36 48 Z" fill="#D9568F" />
      <path d="M78 56 C 90 52 100 62 92 72 C 84 78 72 72 74 64 Z" fill="#D9568F" />
      <path d="M98 36 C 106 34 112 40 108 46 C 104 50 96 46 98 36 Z" fill="#D9568F" />
      <ellipse cx="66" cy="86" rx="10" ry="6" fill="#F9C0D8" stroke="#151515" strokeWidth="3" />
      <path d="M114 22 C 108 18 104 10 108 6" stroke="#151515" strokeWidth="3" fill="#FFF3D6" />
      <path d="M146 22 C 152 18 156 10 152 6" stroke="#151515" strokeWidth="3" fill="#FFF3D6" />
      <path d="M110 26 L 106 4 L 116 18 Z" fill="#FFF3D6" stroke="#151515" strokeWidth="3" strokeLinejoin="round" />
      <path d="M150 26 L 154 4 L 144 18 Z" fill="#FFF3D6" stroke="#151515" strokeWidth="3" strokeLinejoin="round" />
      <ellipse cx="102" cy="32" rx="10" ry="6" fill="#F27BAE" stroke="#151515" strokeWidth="3" transform="rotate(-25 102 32)" />
      <ellipse cx="158" cy="32" rx="10" ry="6" fill="#F27BAE" stroke="#151515" strokeWidth="3" transform="rotate(25 158 32)" />
      <path d="M110 26 C 110 16 150 16 150 26 L 152 58 C 152 66 108 66 108 58 Z" fill="#F27BAE" stroke="#151515" strokeWidth="4" />
      <circle cx="120" cy="36" r="4.5" fill="#151515" />
      <circle cx="140" cy="36" r="4.5" fill="#151515" />
      <circle cx="121.5" cy="34.5" r="1.5" fill="#fff" />
      <circle cx="141.5" cy="34.5" r="1.5" fill="#fff" />
      <ellipse cx="130" cy="56" rx="22" ry="13" fill="#F9C0D8" stroke="#151515" strokeWidth="4" />
      <ellipse cx="122" cy="56" rx="3.2" ry="4.2" fill="#151515" />
      <ellipse cx="138" cy="56" rx="3.2" ry="4.2" fill="#151515" />
      <g transform="translate(139 10) rotate(28)">
        <path d="M-14 12 L0 -22 L16 12 Z" fill="#E63946" stroke="#151515" strokeWidth="3" strokeLinejoin="round" />
        <circle cx="0" cy="-23" r="5" fill="#fff" stroke="#151515" strokeWidth="2.5" />
        <rect x="-17" y="9" width="36" height="8" rx="4" fill="#fff" stroke="#151515" strokeWidth="2.5" />
      </g>
    </svg>
  );
}

/** White question card with a mint (or pink) wave and the peeking cow (owner HM-04 2026-12-12: no "Question n" label on any card). */
/**
 * P1-4 (2026-12-14): the projector card keeps its size, so a long question (real maxima: en 92, ar 78, hy 91 characters)
 * would run into the wave/cow. Measure after layout and shrink the text in small steps until it sits above the wave
 * (never below 45 % of the normal size). Phone cards scroll with the page and are not changed.
 */
function useFitText(on: boolean, deps: unknown[]) {
  const card = useRef<HTMLElement | null>(null);
  const txt = useRef<HTMLSpanElement | null>(null);
  const [fit, setFit] = useState(1);
  useLayoutEffect(() => {
    if (!on) return;
    let alive = true;
    const run = () => {
      const c = card.current;
      const el = txt.current;
      if (!alive || !c || !el) return;
      let f = 1;
      el.style.setProperty('--qfit', '1');
      while (f > 0.45 && el.offsetTop + el.offsetHeight > c.clientHeight + 1) {
        f = Math.round((f - 0.05) * 100) / 100;
        el.style.setProperty('--qfit', String(f));
      }
      setFit(f);
    };
    run();
    void document.fonts?.ready.then(run);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, ...deps]);
  return { card, txt, fit };
}

export function QuestionCard({ text, dir = 'ltr', wave = 'mint', size = 'projector', children, selected, onClick, className, style }: { text: ReactNode; dir?: 'ltr' | 'rtl'; wave?: 'mint' | 'pink'; size?: 'projector' | 'phone' | 'small'; children?: ReactNode; selected?: boolean; onClick?: () => void; className?: string; style?: CSSProperties }) {
  const Tag = onClick ? 'button' : 'div';
  const qtext = (style as Record<string, unknown> | undefined)?.['--qtext'];
  const { card, txt, fit } = useFitText(size === 'projector', [text, dir, qtext, style?.width]);
  return (
    <Tag ref={card as never} type={onClick ? 'button' : undefined} className={`${s.card} ${s[`card_${size}`]} ${selected ? s.cardSelected : ''} ${className ?? ''}`} style={style} onClick={onClick} aria-pressed={onClick ? !!selected : undefined}>
      <svg className={s.wave} viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 14 C 20 4 40 24 60 12 C 75 4 88 8 100 14 L100 36 L0 36 Z" fill={wave === 'mint' ? '#5ED3C2' : '#F27BAE'} />
      </svg>
      <span className={s.cardCow}>
        <CowFace size={size === 'projector' ? 108 : 64} />
      </span>
      <span ref={txt} className={s.cardText} dir={dir} lang={dir === 'rtl' ? 'ar' : undefined} style={size === 'projector' ? ({ ['--qfit' as string]: fit } as CSSProperties) : undefined}>
        {text}
      </span>
      {children}
    </Tag>
  );
}

/** Cow-pattern card back with the logo (Herd-Choosing pile). */
export function CardBack({ style }: { style?: CSSProperties }) {
  return (
    <div className={s.cardBack} style={style} aria-hidden="true">
      <svg className={s.backSpot} style={{ left: -30, top: -30, width: 140, height: 120 }} viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d={SPOT_A} fill="#151515" />
      </svg>
      <svg className={s.backSpot} style={{ right: -20, top: 20, width: 90, height: 70 }} viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d={SPOT_B} fill="#151515" />
      </svg>
      <svg className={s.backSpot} style={{ right: -10, bottom: -30, width: 130, height: 110 }} viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d={SPOT_C} fill="#151515" />
      </svg>
      <svg className={s.backSpot} style={{ left: -10, bottom: 40, width: 70, height: 60 }} viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d={SPOT_B} fill="#F27BAE" />
      </svg>
      {/* eslint-disable-next-line @next/next/no-img-element -- local brand artwork */}
      <img className={s.backLogo} src="/images/brand/logo-sticker.png" alt="" width={96} height={96} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
      <span className={s.backName}>Board Batikh</span>
    </div>
  );
}
