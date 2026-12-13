'use client';

import type { PublicPlayer } from '@board-batikh/shared';
import type { CSSProperties, ReactNode } from 'react';
import { Avatar } from '@/components/shell/Avatar';
import s from './hues.module.css';

/**
 * Hues and Cues · art (boards screens/hues/*): a dark stage inside a multicolour pixel frame, Anton headings,
 * the 30 × 16 colour board with coordinates on all four sides, avatar pins with the player's colour ring.
 */
export const ROWS = 'ABCDEFGHIJKLMNOP'.split('');
export const COLS = 30;
export const idx = (row: number, col: number) => row * COLS + col;
export const coordOf = (row: number, col: number) => `${ROWS[row]}${col + 1}`;
export function parseCoord(c: string | null | undefined): { row: number; col: number } | null {
  const m = c ? /^([A-P])(\d{1,2})$/.exec(c) : null;
  if (!m) return null;
  const col = Number(m[2]) - 1;
  return col >= 0 && col < COLS ? { row: ROWS.indexOf(m[1]!), col } : null;
}
export const dist = (a: string, b: string) => {
  const x = parseCoord(a);
  const y = parseCoord(b);
  return x && y ? Math.max(Math.abs(x.row - y.row), Math.abs(x.col - y.col)) : 99;
};

const FRAME = ['#e74c3c', '#f39c12', '#f1c40f', '#2ecc71', '#1abc9c', '#3498db', '#9b59b6', '#e84393', '#fd79a8', '#00cec9', '#6c5ce7', '#fab1a0'];

/** Full-window backdrop: dark stage + the multicolour pixel frame (decorative). */
export function HuesBackdrop({ variant }: { variant: 'projector' | 'phone' }) {
  const n = variant === 'phone' ? 40 : 60;
  const strip = (dir: 'h' | 'v') => (
    <div className={dir === 'h' ? s.frameH : s.frameV}>
      {Array.from({ length: n }, (_, i) => (
        <i key={i} style={{ background: FRAME[(i * 7) % FRAME.length] }} />
      ))}
    </div>
  );
  return (
    <div className={`${s.backdrop} ${variant === 'phone' ? s.backdropPhone : ''}`} aria-hidden="true">
      <div className={s.frameTop}>{strip('h')}</div>
      <div className={s.frameBottom}>{strip('h')}</div>
      <div className={s.frameLeft}>{strip('v')}</div>
      <div className={s.frameRight}>{strip('v')}</div>
    </div>
  );
}

export function HuesTitle({ size = 64 }: { size?: number }) {
  return (
    <h1 className={s.title} style={{ fontSize: size }}>
      HUES <span style={{ fontSize: size * 0.42 }}>AND</span> CUES
    </h1>
  );
}

/** An avatar pin with the player's colour ring. */
export function Pin({ player, size, className, style }: { player: PublicPlayer | undefined; size: number; className?: string; style?: CSSProperties }) {
  if (!player) return null;
  return (
    <span className={`${s.pin} ${className ?? ''}`} style={{ width: size, height: size, boxShadow: `0 0 0 ${Math.max(2, Math.round(size / 14))}px ${player.color}, 0 3px 6px rgba(0,0,0,0.55)`, ...style }} title={player.name}>
      <Avatar name={player.name} color={player.color} photoUrl={player.photoUrl} size={size} outline={0} />
    </span>
  );
}

/**
 * The colour board (projector). `cell` = square size in stage px. Optional: markers (pins), the scoring frame
 * around `target` (3×3 frame + dashed touching ring), dimming of everything outside the scoring area, a window
 * (rows/cols range) for zoomed insets, and point badges per marker.
 */
export function Board({
  hex,
  cell,
  markers = [],
  players,
  target = null,
  dimOutside = false,
  rows = [0, 15],
  cols = [0, 29],
  badges = false,
  labels = true,
  children,
}: {
  hex: string[];
  cell: number;
  markers?: { player: string; coord: string }[];
  players: PublicPlayer[];
  target?: string | null;
  dimOutside?: boolean;
  rows?: [number, number];
  cols?: [number, number];
  badges?: boolean;
  labels?: boolean;
  children?: ReactNode;
}) {
  const map = new Map(players.map((p) => [p.id, p]));
  const nr = rows[1] - rows[0] + 1;
  const nc = cols[1] - cols[0] + 1;
  const t = parseCoord(target);
  const byCell = new Map<string, string[]>();
  for (const m of markers) byCell.set(m.coord, [...(byCell.get(m.coord) ?? []), m.player]);
  const lab = labels ? Math.round(cell * 0.75) : 0;
  return (
    <div className={s.board} style={{ padding: labels ? 10 : 6, ['--cell' as string]: `${cell}px` } as CSSProperties}>
      <div className={s.boardGrid} style={{ gridTemplateColumns: `${lab}px repeat(${nc}, ${cell}px) ${lab}px`, gridTemplateRows: `${lab}px repeat(${nr}, ${cell}px) ${lab}px` }}>
        {labels ? <span /> : null}
        {labels ? Array.from({ length: nc }, (_, c) => <b key={`t${c}`} className={s.lab}>{cols[0] + c + 1}</b>) : null}
        {labels ? <span /> : null}
        {Array.from({ length: nr }, (_, r) => {
          const row = rows[0] + r;
          return [
            labels ? (
              <b key={`l${r}`} className={s.lab}>
                {ROWS[row]}
              </b>
            ) : null,
            ...Array.from({ length: nc }, (_, c) => {
              const col = cols[0] + c;
              const coord = coordOf(row, col);
              const d = t ? Math.max(Math.abs(t.row - row), Math.abs(t.col - col)) : 9;
              const ps = byCell.get(coord) ?? [];
              return (
                <span key={coord} className={`${s.sq} ${dimOutside && d > 2 ? s.sqDim : ''} ${t && d === 0 ? s.sqTarget : ''}`} style={{ background: hex[idx(row, col)] }} data-coord={coord}>
                  {ps.slice(0, 1).map((p) => (
                    <Pin key={p} player={map.get(p)} size={Math.round(cell * 0.86)} className={s.sqPin} />
                  ))}
                  {ps.length > 1 ? <em className={s.more}>+{ps.length - 1}</em> : null}
                  {badges && t && ps.length ? <em className={s.badge}>+{[3, 2, 1][d] ?? 0}</em> : null}
                </span>
              );
            }),
            labels ? (
              <b key={`r${r}`} className={s.lab}>
                {ROWS[row]}
              </b>
            ) : null,
          ];
        })}
        {labels ? <span /> : null}
        {labels ? Array.from({ length: nc }, (_, c) => <b key={`b${c}`} className={s.lab}>{cols[0] + c + 1}</b>) : null}
        {labels ? <span /> : null}
      </div>
      {t && t.row >= rows[0] && t.row <= rows[1] && t.col >= cols[0] && t.col <= cols[1] ? (
        <>
          {/* touching ring (5×5, dashed) and the 3×3 scoring frame — clipped to the board at the edges */}
          <FrameBox cell={cell} lab={lab} pad={labels ? 10 : 6} rows={rows} cols={cols} r0={t.row - 2} c0={t.col - 2} span={5} className={s.ringOuter!} />
          <FrameBox cell={cell} lab={lab} pad={labels ? 10 : 6} rows={rows} cols={cols} r0={t.row - 1} c0={t.col - 1} span={3} className={s.ringFrame!} />
        </>
      ) : null}
      {children}
    </div>
  );
}

function FrameBox({ cell, lab, pad, rows, cols, r0, c0, span, className }: { cell: number; lab: number; pad: number; rows: [number, number]; cols: [number, number]; r0: number; c0: number; span: number; className: string }) {
  const top = Math.max(r0, rows[0]);
  const left = Math.max(c0, cols[0]);
  const bottom = Math.min(r0 + span - 1, rows[1]);
  const right = Math.min(c0 + span - 1, cols[1]);
  return <span className={className} style={{ top: pad + lab + (top - rows[0]) * cell, left: pad + lab + (left - cols[0]) * cell, width: (right - left + 1) * cell, height: (bottom - top + 1) * cell }} />;
}
