'use client';

import type { PublicPlayer } from '@board-batikh/shared';
import type { CSSProperties, ReactNode } from 'react';
import { Avatar } from '@/components/shell/Avatar';
import s from './wave.module.css';

/**
 * Wavelength · art (boards screens/wave/*, generator source/generators/wave.py): teal device with stars and a few
 * snowflakes, multicolour stripe band, the cream half-dial with a scalloped rim, starry sliding cover, red knob, mint
 * needle and the five scoring wedges (yellow 2 · orange 3 · blue 4 · orange 3 · yellow 2, each 5.2 % of the
 * spectrum). The physical axis is ALWAYS 0 = left … 100 = right, whatever the text direction.
 */
export const WAVE = { teal: '#1D6F8F', deep: '#135570', cream: '#F4ECDC', ink: '#14243A', sky: '#1E1B4B', red: '#E0393B', needle: '#9ED9CF', yellow: '#F2B33D', orange: '#EE7B30', blue: '#3E9FC6', team: ['#A99DC7', '#86CFC6'] as const, ring: ['#8E80AB', '#86CFC6'] as const };
const CX = 500;
const CY = 470;
const R = 400;
const Z = 5.2;
const pt = (p: number, r: number) => {
  const th = Math.PI * (1 - p / 100);
  return [CX + r * Math.cos(th), CY - r * Math.sin(th)] as const;
};
function wedge(p1: number, p2: number, r: number) {
  const a = Math.max(0, p1);
  const b = Math.min(100, p2);
  if (b <= a) return null;
  const [x1, y1] = pt(a, r);
  const [x2, y2] = pt(b, r);
  return `M${CX} ${CY} L${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`;
}
const UPPER_STARS = Array.from({ length: 80 }, (_, i) => ({ x: 120 + ((i * 197) % 760), y: 90 + ((i * 113) % 360), r: [1.5, 2, 2.5, 3][i % 4]!, o: [0.5, 0.8, 1][i % 3]! }));
/** The cover turns (WL-MOTION-01), so the star field fills the WHOLE disc: the upper half + its point mirror below. */
const STARS = [...UPPER_STARS, ...UPPER_STARS.map((st) => ({ ...st, x: 2 * CX - st.x, y: 2 * CY - st.y }))];

export function WaveBackdrop({ variant }: { variant: 'projector' | 'phone' }) {
  const STRIPES = ['#86CFC6', '#F4ECDC', '#EE7B30', '#F4B8B0', '#8E80AB', '#2E7D4F', '#F4ECDC', '#E0393B', '#F4B8B0', '#86CFC6', '#111', '#F4ECDC', '#EE7B30', '#E0393B', '#8E80AB', '#2E7D4F', '#86CFC6', '#F4ECDC', '#F2B33D', '#F4B8B0', '#E0393B', '#F4ECDC', '#86CFC6', '#8E80AB'];
  return (
    <div className={`${s.backdrop} ${variant === 'phone' ? s.backdropPhone : ''}`} aria-hidden="true">
      {Array.from({ length: 40 }, (_, i) => (
        <i key={i} className={s.star} style={{ left: `${(i * 37) % 100}%`, top: `${(i * 53) % 90}%`, animationDelay: `${(i % 7) * 0.6}s` }} />
      ))}
      {Array.from({ length: 10 }, (_, i) => (
        <i key={`f${i}`} className={s.flake} style={{ left: `${(i * 11 + 4) % 100}%`, animationDelay: `${i * 1.7}s`, animationDuration: `${12 + (i % 5) * 2}s` }}>
          ✱
        </i>
      ))}
      <div className={s.stripes}>
        {STRIPES.map((c, i) => (
          <i key={i} style={{ background: c }} />
        ))}
      </div>
    </div>
  );
}

export function WaveTitle({ size = 72 }: { size?: number }) {
  return (
    <h1 className={s.title} style={{ fontSize: size }}>
      Wavelength
    </h1>
  );
}

/**
 * The half-dial. cover: closed (starry, optionally spinning) or open (cream face + wedges around `target`).
 * spinning / settle / coverAngle: cover motion only (WL-MOTION-01) — it carries no information about the target.
 * needle: the live/locked mint needle; pins: avatar needles (warm-up reveal); mirror: coloured team needles.
 */
export function Dial({
  width,
  cover,
  target = null,
  needle = null,
  spinning = false,
  settle = false,
  coverAngle = 0,
  pins = [],
  mirror = [],
}: {
  width: number;
  cover: 'closed' | 'open';
  target?: number | null;
  needle?: number | null;
  spinning?: boolean;
  /** the cover slows down and settles (the psychic just tapped Spin) — projector only, purely visual */
  settle?: boolean;
  /** resting angle of the starry cover, from a NON-secret seed (turn number) — never derived from the target */
  coverAngle?: number;
  pins?: { pos: number; player: PublicPlayer | undefined; hi?: boolean }[];
  mirror?: { pos: number; color: string; label: string }[];
}) {
  const h = Math.round((width * 560) / 1000);
  const bands = target === null ? [] : ([[-2.5, WAVE.yellow, 2], [-1.5, WAVE.orange, 3], [-0.5, WAVE.blue, 4], [0.5, WAVE.orange, 3], [1.5, WAVE.yellow, 2]] as const);
  return (
    <svg className={s.dial} width={width} height={h} viewBox="0 0 1000 560" role="img" aria-label={cover === 'open' && target !== null ? `Dial open, target at ${target}` : 'Dial, cover closed'}>
      <defs>
        <clipPath id="wl-top">
          <rect x={0} y={-60} width={1000} height={CY + 60} />
        </clipPath>
        <clipPath id="wl-half">
          <path d={`M${CX - R} ${CY} A${R} ${R} 0 0 1 ${CX + R} ${CY} Z`} />
        </clipPath>
      </defs>
      {/* scalloped rim — top half only (mockup generator clips it at the base) */}
      <g clipPath="url(#wl-top)">
        <circle cx={CX} cy={CY} r={R + 22} fill={WAVE.cream} />
        {Array.from({ length: 45 }, (_, i) => {
          const th = (Math.PI * i) / 44;
          return <circle key={i} cx={CX + (R + 22) * Math.cos(th)} cy={CY - (R + 22) * Math.sin(th)} r={16} fill={WAVE.cream} />;
        })}
      </g>
      <rect x={30} y={466} width={940} height={90} rx={26} fill={WAVE.deep} stroke={WAVE.ink} strokeWidth={6} />
      <g fill={WAVE.cream} opacity={0.35}>
        {[80, 102, 124, 146, 168, 190, 790, 812, 834, 856, 878, 900].map((x) => (
          <rect key={x} x={x} y={500} width={10} height={26} rx={5} />
        ))}
      </g>
      <path d={wedge(0, 100, R)!} fill={WAVE.cream} stroke={WAVE.ink} strokeWidth={6} />
      {cover === 'open'
        ? bands.map(([k, c, n]) => {
            const a = target! + k * Z;
            const d = wedge(a, a + Z, R - 8);
            const m = a + Z / 2;
            const [x, y] = pt(m, R - 48);
            return d ? (
              <g key={k} className={s.band}>
                <path d={d} fill={c} stroke={WAVE.ink} strokeWidth={3} />
                {m > 1 && m < 99 && !pins.length ? (
                  <text x={x} y={y} textAnchor="middle" dominantBaseline="middle" className={s.bandNum} transform={`rotate(${((m - 50) * 1.8).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)})`}>
                    {n}
                  </text>
                ) : null}
              </g>
            ) : null;
          })
        : null}
      {cover === 'closed' ? (
        <g clipPath="url(#wl-half)">
          <g className={`${s.cover} ${spinning ? s.spinning : settle ? s.settle : ''}`} data-cover={spinning ? 'spinning' : settle ? 'settle' : 'rest'} style={{ transformOrigin: `${CX}px ${CY}px`, ['--rest' as string]: `${coverAngle}deg` } as CSSProperties}>
            <circle cx={CX} cy={CY} r={R - 6} fill={WAVE.sky} />
            {STARS.map((st, i) => (
              <circle key={i} cx={st.x} cy={st.y} r={st.r} fill="#fff" opacity={st.o} />
            ))}
            <circle cx={CX} cy={CY} r={R - 6} fill="none" stroke="#2C2870" strokeWidth={40} opacity={0.5} />
          </g>
        </g>
      ) : null}
      {pins.map((p, i) => {
        const [x, y] = pt(p.pos, R - 30);
        return (
          <g key={i} className={s.pinIn} style={{ animationDelay: `${i * 120}ms` } as CSSProperties}>
            <line x1={CX} y1={CY} x2={x} y2={y} stroke={WAVE.ink} strokeWidth={p.hi ? 12 : 8} strokeLinecap="round" />
            <line x1={CX} y1={CY} x2={x} y2={y} stroke={p.hi ? WAVE.needle : '#cfe9e4'} strokeWidth={p.hi ? 6 : 3} strokeLinecap="round" />
            <foreignObject x={x - 30} y={y - 30} width={60} height={60}>
              {p.player ? <Avatar name={p.player.name} color={p.player.color} photoUrl={p.player.photoUrl} size={60} outline={p.hi ? 5 : 3} /> : null}
            </foreignObject>
          </g>
        );
      })}
      {/* warm-up reveal (owner 2026-12-15): the guess pins sit on the rim, so the zone numbers move inward (still inside
          their zone) and are drawn above the needles — a pin never covers a number */}
      {cover === 'open' && pins.length
        ? bands.map(([k, , n]) => {
            const m = target! + k * Z + Z / 2;
            if (!(m > 1 && m < 99)) return null;
            const [x, y] = pt(m, R - 118);
            return (
              <text key={`n${k}`} x={x} y={y} textAnchor="middle" dominantBaseline="middle" className={`${s.bandNum} ${s.bandNumOver}`} transform={`rotate(${((m - 50) * 1.8).toFixed(0)} ${x.toFixed(0)} ${y.toFixed(0)})`}>
                {n}
              </text>
            );
          })
        : null}
      {mirror.map((m, i) => {
        const [x, y] = pt(m.pos, R - 30);
        const [lx, ly] = pt(m.pos, R + 70);
        return (
          <g key={i}>
            <line x1={CX} y1={CY} x2={x} y2={y} stroke={WAVE.ink} strokeWidth={36} strokeLinecap="round" />
            <line x1={CX} y1={CY} x2={x} y2={y} stroke={m.color} strokeWidth={26} strokeLinecap="round" />
            <text x={lx} y={ly} textAnchor="middle" className={s.mirrorTag}>
              {m.label}
            </text>
          </g>
        );
      })}
      {needle !== null ? (
        <g className={s.needle} style={{ transform: `rotate(${((needle - 50) * 1.8).toFixed(2)}deg)`, transformOrigin: `${CX}px ${CY}px` }}>
          <line x1={CX} y1={CY} x2={CX} y2={CY - (R - 30)} stroke={WAVE.ink} strokeWidth={36} strokeLinecap="round" />
          <line x1={CX} y1={CY} x2={CX} y2={CY - (R - 30)} stroke={WAVE.needle} strokeWidth={26} strokeLinecap="round" />
        </g>
      ) : null}
      <circle cx={CX} cy={CY} r={62} fill={WAVE.red} stroke={WAVE.ink} strokeWidth={6} />
      <circle cx={CX - 18} cy={CY - 20} r={14} fill="#fff" opacity={0.35} />
    </svg>
  );
}

/** Spectrum ends: lilac card ← left · mint card right →. Physical left stays left (dir only affects the text). */
export function Ends({ left, right, dir, width, size = 32 }: { left: string; right: string; dir: 'ltr' | 'rtl'; width: number; size?: number }) {
  return (
    <div className={s.ends} style={{ width, fontSize: size }} dir="ltr">
      <span className={s.endL} dir={dir}>
        <b aria-hidden="true">←</b> {left}
      </span>
      <span className={s.endR} dir={dir}>
        {right} <b aria-hidden="true">→</b>
      </span>
    </div>
  );
}

/** One team's side panel: name pill, big score, pips, avatars (Psychic / Dial badges), status line. */
export function TeamPanel({ team, index, score, target, players, psychic, holder, active, status }: { team: { name: string; members: string[] }; index: 0 | 1; score: number; target: number; players: PublicPlayer[]; psychic: string | null; holder: string | null; active: boolean; status?: ReactNode }) {
  const map = new Map(players.map((p) => [p.id, p]));
  return (
    <div className={`${s.panel} ${active ? s.panelActive : ''}`} style={{ ['--team' as string]: WAVE.team[index], ['--ring' as string]: WAVE.ring[index] } as CSSProperties}>
      <span className={s.teamPill}>{team.name}</span>
      <div className={s.scoreRow}>
        <b className={s.bigScore}>{score}</b>
        <span className={s.scoreOf}>
          points
          <br />
          of {target}
        </span>
      </div>
      <div className={s.pips} aria-hidden="true">
        {Array.from({ length: target }, (_, i) => (
          <i key={i} className={i < score ? s.pipOn : undefined} />
        ))}
      </div>
      <div className={s.members}>
        {team.members.map((id) => {
          const p = map.get(id);
          return p ? (
            <span key={id} className={s.member} title={p.name}>
              <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={62} outline={4} />
              {id === psychic ? <em className={s.badge}>Psychic</em> : id === holder ? <em className={s.badge}>Dial</em> : null}
            </span>
          ) : null;
        })}
      </div>
      {status ? <p className={s.status}>{status}</p> : null}
    </div>
  );
}
