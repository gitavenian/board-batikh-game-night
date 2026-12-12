'use client';

import type { PublicPlayer } from '@board-batikh/shared';
import type { CSSProperties, ReactNode } from 'react';
import { Avatar } from '@/components/shell/Avatar';
import type { FishRole } from './types';
import s from './fishy.module.css';

/**
 * Sounds Fishy · art (ux-ui.md "Sounds Fishy", boards screens/fishy/*): warm cream background with big
 * scale-pattern fish at the edges (coral / salmon / red herrings + one blue fish), pastel snow, navy text,
 * coral #EC6F62 · red #C9443F · blue-teal #3E9FC6 / #5CC4C9 · navy #24324F, copper coins. Players are avatars
 * inside floating bubbles; a removed bubble pops into a red herring "+1" or a blue Kipper "KIPPER!".
 * Decoration never sits above text.
 */

export const FISHY = { coral: '#EC6F62', red: '#C9443F', blue: '#3E9FC6', teal: '#5CC4C9', navy: '#24324F', salmon: '#F4A79A' } as const;

/** A scale-pattern fish (pure SVG; `flip` swims to the left). */
export function Fish({ color = FISHY.red, width = 160, flip = false, style, className }: { color?: string; width?: number; flip?: boolean; style?: CSSProperties; className?: string }) {
  const id = `sc${color.replace('#', '')}`;
  return (
    <svg className={className} width={width} height={width * 0.48} viewBox="0 0 200 96" style={{ transform: flip ? 'scaleX(-1)' : undefined, ...style }} aria-hidden="true">
      <defs>
        <pattern id={id} width="14" height="10" patternUnits="userSpaceOnUse">
          <path d="M0 10 A7 7 0 0 1 14 10" fill="none" stroke="rgba(255,255,255,.45)" strokeWidth="1.6" />
        </pattern>
      </defs>
      <path d="M156 48 L198 16 L190 48 L198 80 Z" fill={color} stroke={FISHY.navy} strokeWidth="3" strokeLinejoin="round" />
      <path d="M78 14 Q96 2 112 12" fill={color} stroke={FISHY.navy} strokeWidth="3" />
      <ellipse cx="88" cy="48" rx="76" ry="34" fill={color} stroke={FISHY.navy} strokeWidth="3" />
      <ellipse cx="88" cy="48" rx="76" ry="34" fill={`url(#${id})`} />
      <path d="M118 22 Q128 48 118 74" fill="none" stroke="rgba(36,50,79,.35)" strokeWidth="2.5" />
      <circle cx="40" cy="42" r="9" fill="#fff" stroke={FISHY.navy} strokeWidth="3" />
      <circle cx="38" cy="42" r="4" fill={FISHY.navy} />
    </svg>
  );
}

const FLAKES = Array.from({ length: 26 }, (_, i) => ({ left: (i * 41) % 100, delay: -((i * 1.9) % 12), dur: 9 + ((i * 7) % 7), size: 5 + (i % 3) * 2, hue: ['#f6c9c2', '#bfe3ea', '#ffffff'][i % 3] }));

export function FishyBackdrop({ variant }: { variant: 'projector' | 'phone' }) {
  const phone = variant === 'phone';
  return (
    <div className={`${s.backdrop} ${phone ? s.backdropPhone : ''}`} aria-hidden="true">
      {(phone ? FLAKES.slice(0, 12) : FLAKES).map((f, i) => (
        <span key={i} className={s.flake} style={{ left: `${f.left}%`, width: f.size, height: f.size, background: f.hue, animationDelay: `${f.delay}s`, animationDuration: `${f.dur}s` }} />
      ))}
      {/* phones keep only the bottom fish (the top corners hold the logo and the gear) */}
      {phone ? null : (
        <>
          <Fish color={FISHY.coral} width={220} flip className={`${s.edgeFish} ${s.efTL}`} />
          <Fish color={FISHY.salmon} width={170} className={`${s.edgeFish} ${s.efTR}`} />
          <Fish color={FISHY.red} width={230} className={`${s.edgeFish} ${s.efR}`} />
        </>
      )}
      <Fish color={FISHY.salmon} width={phone ? 80 : 210} flip className={`${s.edgeFish} ${s.efBL}`} />
      <Fish color={FISHY.blue} width={phone ? 80 : 200} className={`${s.edgeFish} ${s.efBR}`} />
      {phone ? null : <Fish color={FISHY.coral} width={150} flip className={`${s.edgeFish} ${s.efB}`} />}
    </div>
  );
}

/** The question card with its red "QUESTION" tag. */
export function QuestionCard({ text, dir, size = 'big', tag = 'Question', children, style }: { text: string; dir?: 'ltr' | 'rtl'; size?: 'big' | 'medium' | 'phone'; tag?: string; children?: ReactNode; style?: CSSProperties }) {
  return (
    <div className={`${s.qcard} ${s[`qcard_${size}`]}`} style={style}>
      <span className={s.qtag}>{tag}</span>
      <p dir={dir ?? 'auto'}>{text}</p>
      {children}
    </div>
  );
}

/** An avatar inside a floating bubble; popped → dashed ring + the revealed fish (+1 / KIPPER!). */
export function Bubble({ player, size = 120, state = 'floating', role = null, label, delay = 0, points }: { player: PublicPlayer | undefined; size?: number; state?: 'floating' | 'speaking' | 'spoken' | 'popped' | 'selected'; role?: FishRole | null; label?: string; delay?: number; points?: number | null }) {
  if (!player) return null;
  const popped = state === 'popped';
  return (
    <div className={`${s.bubbleWrap} ${state === 'speaking' ? s.bubbleSpeaking : ''}`} style={{ animationDelay: `${delay}ms` }}>
      <div className={`${s.bubble} ${popped ? (role === 'kipper' ? s.poppedKipper : s.popped) : ''} ${state === 'spoken' ? s.bubbleSpoken : ''}`} style={{ width: size, height: size, animationDelay: `${(delay % 1600) * 1.3}ms` }}>
        <Avatar name={player.name} color={player.color} photoUrl={player.photoUrl} size={Math.round(size * 0.66)} outline={4} />
      </div>
      {popped && role ? (
        <div className={s.revealFish}>
          <Fish color={role === 'kipper' ? FISHY.blue : FISHY.red} width={Math.round(size * 0.9)} />
          {role === 'kipper' ? <b className={s.kipperWord}>KIPPER!</b> : points != null ? <b className={s.plusOne}>+{points}</b> : null}
        </div>
      ) : null}
      <span className={s.bubbleName}>{label ?? player.name}</span>
    </div>
  );
}

/** Copper coins for points (scoreboard rows, running Guesser points). */
export function Coins({ n, size = 34 }: { n: number; size?: number }) {
  return (
    <span className={s.coins} aria-label={`${n} points`}>
      {Array.from({ length: Math.max(0, n) }, (_, i) => (
        <i key={i} className={s.coin} style={{ width: size, height: size, animationDelay: `${i * 40}ms` }} />
      ))}
    </span>
  );
}
