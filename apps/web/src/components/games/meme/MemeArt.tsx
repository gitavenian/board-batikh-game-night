'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { photoSrc } from '@/lib/photo';
import s from './meme.module.css';

/**
 * What Do You Meme · art (ux-ui.md "What Do You Meme", boards screens/meme/*): a light retro computer desktop
 * (dotted background, soft teal / pink / purple glows, pixel snow), navy windows with pixel-font title bars
 * and three coloured dots, a navy taskbar with a pink top line, a wooden photo easel, navy caption cards with
 * white text, white card backs with the Board Batikh logo. Impact headings use Anton (the approved Impact
 * stand-in); captions Arial bold. No copied logo or branding. Decorative layers never sit above text.
 */

const FLAKES = Array.from({ length: 34 }, (_, i) => ({ left: (i * 37) % 100, delay: -((i * 1.7) % 11), dur: 8 + ((i * 5) % 6), size: i % 3 === 0 ? 8 : 6 }));

export function MemeBackdrop({ variant }: { variant: 'projector' | 'phone' }) {
  const flakes = variant === 'phone' ? FLAKES.slice(0, 14) : FLAKES;
  return (
    <div className={`${s.desktop} ${variant === 'phone' ? s.desktopPhone : ''}`} aria-hidden="true">
      <span className={`${s.glow} ${s.glowTeal}`} />
      <span className={`${s.glow} ${s.glowPink}`} />
      <span className={`${s.glow} ${s.glowPurple}`} />
      {flakes.map((f, i) => (
        <span key={i} className={s.pixelFlake} style={{ left: `${f.left}%`, width: f.size, height: f.size, animationDelay: `${f.delay}s`, animationDuration: `${f.dur}s` }} />
      ))}
      {variant === 'projector' ? (
        <>
          <div className={s.icons}>
            <DesktopIcon label="memes" kind="folder" />
            <DesktopIcon label="xmas.jpg" kind="file" />
            <DesktopIcon label="cringe" kind="trash" />
          </div>
          <Taskbar />
        </>
      ) : null}
    </div>
  );
}

function DesktopIcon({ label, kind }: { label: string; kind: 'folder' | 'file' | 'trash' }) {
  return (
    <span className={s.icon}>
      <svg width="44" height="40" viewBox="0 0 24 22" fill="none" stroke="#1F2A5C" strokeWidth="1.8" strokeLinejoin="round">
        {kind === 'folder' ? <path d="M2 5h7l2 2h11v12H2z" /> : kind === 'trash' ? <path d="M5 6h14l-1.5 14h-11zM3 6h18M9 3h6v3M10 10v7M14 10v7" /> : <path d="M5 2h9l5 5v13H5zM14 2v5h5" />}
      </svg>
      <span className={s.iconLabel}>{label}</span>
    </span>
  );
}

/** Navy taskbar with a pink top line, "▣ Board Batikh" and the laptop's clock (decorative). */
export function Taskbar() {
  const [clock, setClock] = useState('');
  useEffect(() => {
    const tick = () => setClock(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className={s.taskbar}>
      <span className={s.startBtn}>▣ Board Batikh</span>
      <span className={s.taskApp}>meme.exe</span>
      <span className={s.clock}>{clock}</span>
    </div>
  );
}

/** A retro window: navy frame + pixel-font title bar with three coloured dots. */
export function MemeWindow({ title, children, className, style, dark = false }: { title: string; children: ReactNode; className?: string; style?: CSSProperties; dark?: boolean }) {
  return (
    <section className={`${s.window} ${dark ? s.windowDark : ''} ${className ?? ''}`} style={style}>
      <header className={s.titleBar}>
        <span>{title}</span>
        <span className={s.dots} aria-hidden="true">
          <i style={{ background: '#17B2C4' }} />
          <i style={{ background: '#6B3FA0' }} />
          <i style={{ background: '#E5197F' }} />
        </span>
      </header>
      <div className={s.windowBody}>{children}</div>
    </section>
  );
}

/** A photo (signed link) — or a neutral placeholder when there is none (e.g. an upload that was not kept). */
export function MemePhoto({ url, alt, className, note }: { url: string | null | undefined; alt: string; className?: string; note?: string }) {
  const src = photoSrc(url ?? null);
  return (
    <span className={`${s.photo} ${className ?? ''}`}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image (never cached as a file)
        <img src={src} alt={alt} draggable={false} />
      ) : (
        <span className={s.photoPlaceholder}>
          <svg width="96" height="80" viewBox="0 0 24 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="2" y="2" width="20" height="16" rx="3" />
            <circle cx="8" cy="8" r="2" />
            <path d="M5 17l6-6 4 4 2-2 4 4" />
          </svg>
          {note ? <span>{note}</span> : null}
        </span>
      )}
    </span>
  );
}

/**
 * Classic meme text over the photo: the caption in Impact-style capitals with a black outline, split
 * into a top and a bottom line (ux-ui.md: "currently flipped caption previewed on it in Impact top/bottom").
 */
export function splitMeme(text: string): [string, string] {
  const words = text.trim().split(/\s+/);
  if (words.length < 4) return ['', text.trim()];
  const half = Math.ceil(text.length / 2);
  let acc = 0;
  let cut = 1;
  for (let i = 0; i < words.length; i += 1) {
    acc += words[i]!.length + 1;
    if (acc >= half) {
      cut = Math.max(1, Math.min(words.length - 1, i + 1));
      break;
    }
  }
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
}

export function MemeText({ text, dir }: { text: string; dir?: 'ltr' | 'rtl' }) {
  const [top, bottom] = dir === 'rtl' ? ['', text] : splitMeme(text);
  const size = (t: string) => (t.length > 60 ? 34 : t.length > 36 ? 42 : 54);
  return (
    <span className={s.memeText} dir={dir ?? 'auto'}>
      <b className={s.memeTop} style={{ fontSize: size(top) }} dir={dir ?? 'auto'}>
        {top}
      </b>
      <b className={s.memeBottom} style={{ fontSize: size(bottom) }} dir={dir ?? 'auto'}>
        {bottom}
      </b>
    </span>
  );
}

/** The wooden easel holding a photo frame. `children` go over the photo (meme text). */
export function Easel({ url, width, children, style, className, note }: { url: string | null | undefined; width: number; children?: ReactNode; style?: CSSProperties; className?: string; note?: string }) {
  // the photo area inside the 16 px mat is exactly 4:3 (the approved photo format) — no letterbox bands
  const h = Math.round((width - 32) * 0.75);
  return (
    <div className={`${s.easel} ${className ?? ''}`} style={{ width, ...style }}>
      <div className={s.frame} style={{ width, height: h + 32 }}>
        <MemePhoto url={url} alt="This round's photo" note={note} />
        {children}
      </div>
      <div className={s.legs} style={{ height: Math.round(width * 0.24) }} aria-hidden="true">
        <i className={s.legL} />
        <i className={s.legM} />
        <i className={s.legR} />
      </div>
    </div>
  );
}

/** Base font size per card size and the readable minimum (MEME-UI-04). */
const CAPTION_FONT = { medium: [26, 17], small: [22, 15], phone: [16, 13], mini: [15, 12] } as const;

/**
 * Long captions scale down (MEME-UI-04): the whole joke stays visible — never truncated, never overflowing — and never
 * below a readable minimum (Arabic / Armenian included; longer text simply makes the card taller).
 */
export function captionFontSize(text: string, size: keyof typeof CAPTION_FONT): number {
  const [base, min] = CAPTION_FONT[size];
  const n = [...text].length;
  const f = n <= 45 ? 1 : n <= 70 ? 0.9 : n <= 100 ? 0.8 : n <= 140 ? 0.7 : 0.62;
  return Math.max(min, Math.round(base * f));
}

/**
 * P1-4 (2026-12-15): on the projector the flipped caption keeps the face-down card's fixed height, so the longest
 * captions (Armenian / Arabic at the 120-character limit) ran past its bottom edge. Shrink the text in 5 % steps until
 * it ends inside the card's padding — never below 55 % of the length-based size. Phone cards are not changed.
 */
function useCaptionFit(on: boolean, key: string) {
  const card = useRef<HTMLElement | null>(null);
  const txt = useRef<HTMLSpanElement | null>(null);
  const [fit, setFit] = useState(1);
  useLayoutEffect(() => {
    const c = card.current;
    const el = txt.current;
    if (!on || !c || !el) return;
    let alive = true;
    const run = () => {
      if (!alive) return;
      const pb = parseFloat(getComputedStyle(c).paddingBottom) || 0;
      let f = 1;
      el.style.setProperty('--cfit', '1');
      while (f > 0.55 && el.offsetTop + el.offsetHeight > c.clientHeight - pb + 1) {
        f = Math.round((f - 0.05) * 100) / 100;
        el.style.setProperty('--cfit', String(f));
      }
      setFit(f);
    };
    run();
    void document.fonts?.ready.then(run);
    return () => {
      alive = false;
    };
  }, [on, key]);
  return { card, txt, fit };
}

/** Navy caption card with white Arial-bold text (MEME-UI-05: no decorative footer on the front). */
export function CaptionCard({ text, dir, size = 'medium', selected = false, onClick, style, className, children }: { text: string; dir?: 'ltr' | 'rtl'; size?: 'medium' | 'small' | 'phone' | 'mini'; selected?: boolean; onClick?: () => void; style?: CSSProperties; className?: string; children?: ReactNode }) {
  const fitOn = size === 'medium' || size === 'small';
  const { card, txt, fit } = useCaptionFit(fitOn, `${text}|${size}|${String(style?.height ?? '')}`);
  const body = (
    <>
      <span ref={txt} className={s.captionText} dir={dir ?? 'auto'} style={{ fontSize: fitOn ? `calc(${captionFontSize(text, size)}px * var(--cfit, ${fit}))` : captionFontSize(text, size) }}>
        {text}
      </span>
      {children}
    </>
  );
  const cls = `${s.caption} ${s[`caption_${size}`]} ${selected ? s.captionSelected : ''} ${className ?? ''}`;
  return onClick ? (
    <button ref={card as never} type="button" className={cls} style={style} onClick={onClick} aria-pressed={selected}>
      {body}
    </button>
  ) : (
    <div ref={card as never} className={cls} style={style}>
      {body}
    </div>
  );
}

/** White card back with a navy border + the Board Batikh logo. */
export function CaptionBack({ size = 'medium', style }: { size?: 'medium' | 'small'; style?: CSSProperties }) {
  return (
    <div className={`${s.back} ${s[`caption_${size}`]}`} style={style} aria-label="Face-down caption">
      {/* eslint-disable-next-line @next/next/no-img-element -- static local artwork */}
      <img className={s.backLogo} src="/images/brand/logo-sticker.png" alt="" />
      <span>Board Batikh</span>
    </div>
  );
}
