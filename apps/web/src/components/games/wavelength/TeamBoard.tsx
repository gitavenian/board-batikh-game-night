'use client';

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { PublicPlayer } from '@board-batikh/shared';
import { Avatar } from '@/components/shell/Avatar';
import s from './wave.module.css';

type Team = { name: string; members: string[] };
type Drop = { kind: 'swap'; player: string } | { kind: 'move'; team: 0 | 1 };

const NO_MOVE = 'Teams must stay balanced — drop onto a player to swap';

/**
 * WL-TEAMS-01 · Wavelength team board on the setup controller's phone.
 * Drag (touch, pen or mouse — Pointer Events) a player onto a player of the other team to SWAP them, or onto the other
 * team's open space to MOVE them there — offered only while the teams stay balanced (±1). While dragging, valid drop
 * targets are outlined and the other team's open space says whether it accepts a move; an invalid drop springs back
 * with a short message. Accessible alternative (no drag): tap a player to select them, then tap a player of the other
 * team (Swap) or the other team's "Move here" button (only when allowed); Escape or tapping them again cancels.
 * The team names, Shuffle and the projector's live preview are unchanged (server state).
 */
export function TeamBoard({ teams, players, names, onName, onMove, onSwap, ring }: { teams: Team[]; players: PublicPlayer[]; names: [string | null, string | null]; onName: (i: 0 | 1, v: string) => void; onMove: (player: string) => void; onSwap: (a: string, b: string) => void; ring: readonly [string, string] }) {
  const map = new Map(players.map((p) => [p.id, p]));
  const [picked, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; from: 0 | 1; x: number; y: number; over: Drop | null } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [shake, setShake] = useState<string | null>(null);
  const start = useRef<{ id: string; from: 0 | 1; x: number; y: number; pointer: number } | null>(null);
  const moved = useRef(false);
  /** the click a browser may send right after a drag ends must not also select (touch sends none, mouse does) */
  const noClickUntil = useRef(0);
  const teamOf = (id: string): 0 | 1 | null => (teams[0]?.members.includes(id) ? 0 : teams[1]?.members.includes(id) ? 1 : null);
  // a selection that no longer exists (someone left) is ignored
  const sel = picked && teamOf(picked) !== null ? picked : null;
  const canMove = (from: 0 | 1) => Math.abs(teams[from]!.members.length - 1 - (teams[1 - from]!.members.length + 1)) <= 1;
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3200);
    return () => clearTimeout(t);
  }, [msg]);
  useEffect(() => {
    if (!sel) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setSel(null);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [sel]);
  const refuse = (id: string) => {
    setMsg(NO_MOVE);
    setShake(id);
    setTimeout(() => setShake(null), 450);
  };
  const apply = (id: string, from: 0 | 1, d: Drop | null) => {
    if (!d) return;
    if (d.kind === 'swap') {
      if (teamOf(d.player) === 1 - from) onSwap(id, d.player);
      return;
    }
    if (d.team === from) return;
    if (!canMove(from)) return refuse(id);
    onMove(id);
  };
  const dropAt = (x: number, y: number, from: 0 | 1, id: string): Drop | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]');
    if (!el) return null;
    const swap = el.dataset.dropPlayer;
    if (swap && swap !== id && teamOf(swap) === 1 - from) return { kind: 'swap', player: swap };
    const team = el.dataset.dropTeam;
    if (team === '0' || team === '1') return { kind: 'move', team: Number(team) as 0 | 1 };
    return null;
  };
  const down = (e: ReactPointerEvent<HTMLButtonElement>, id: string, from: 0 | 1) => {
    if (e.button !== 0) return;
    start.current = { id, from, x: e.clientX, y: e.clientY, pointer: e.pointerId };
    moved.current = false;
  };
  const move = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const st = start.current;
    if (!st || st.pointer !== e.pointerId) return;
    if (!moved.current && Math.hypot(e.clientX - st.x, e.clientY - st.y) < 8) return;
    if (!moved.current) {
      moved.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      setSel(null);
    }
    setDrag({ id: st.id, from: st.from, x: e.clientX, y: e.clientY, over: dropAt(e.clientX, e.clientY, st.from, st.id) });
  };
  const up = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const st = start.current;
    start.current = null;
    if (!st || !moved.current) return; // a plain tap → onClick (select)
    moved.current = false;
    noClickUntil.current = e.timeStamp + 400;
    const d = dropAt(e.clientX, e.clientY, st.from, st.id);
    setDrag(null);
    if (d?.kind === 'move' && d.team !== st.from && !canMove(st.from)) return refuse(st.id);
    if (!d || (d.kind === 'move' && d.team === st.from)) {
      if (d === null && e.type === 'pointerup') setMsg('Drop onto a player of the other team to swap, or onto the other team');
      return;
    }
    apply(st.id, st.from, d);
  };
  const cancel = () => {
    start.current = null;
    moved.current = false;
    setDrag(null);
  };
  const tap = (id: string, team: 0 | 1, at: number) => {
    if (at < noClickUntil.current) return;
    if (sel === id) return setSel(null);
    const sf = sel ? teamOf(sel) : null;
    if (sel && sf !== null && sf !== team) {
      onSwap(sel, id);
      setSel(null);
      return;
    }
    setSel(id);
  };
  const selFrom = sel ? teamOf(sel) : null;
  const dragging = drag?.id ?? null;
  const fromTeam = drag ? drag.from : selFrom;
  return (
    <>
      <div className={s.teamsGrid} data-dragging={dragging ? '' : undefined}>
        {([0, 1] as const).map((i) => {
          const target = fromTeam !== null && fromTeam !== i; // the other team, while someone is picked up
          const moveOk = target && canMove(fromTeam as 0 | 1);
          const overHere = drag?.over?.kind === 'move' && drag.over.team === i;
          return (
            <div key={i} className={`${s.teamCol} ${target ? (moveOk ? s.dropOk : s.dropNo) : ''} ${overHere ? s.dropOver : ''}`} data-drop="" data-drop-team={i} data-team-col={i}>
              <input
                className={`${s.input} ${s.teamInput}`}
                style={{ ['--team-ring' as string]: ring[i] } as React.CSSProperties}
                placeholder={`Team ${i + 1} name`}
                aria-label={`Team ${i + 1} name`}
                maxLength={24}
                dir="auto"
                value={names[i] ?? teams[i]?.name ?? ''}
                onChange={(e) => onName(i, e.target.value)}
              />
              <p className={s.teamCount} aria-live="polite">
                {teams[i]?.members.length ?? 0} player{(teams[i]?.members.length ?? 0) === 1 ? '' : 's'}
              </p>
              {(teams[i]?.members ?? []).map((id) => {
                const p = map.get(id);
                if (!p) return null;
                const swapTarget = target && id !== dragging;
                const over = drag?.over?.kind === 'swap' && drag.over.player === id;
                const label = sel === id ? `${p.name} selected — tap a player of the other team to swap, or Move here` : swapTarget && sel ? `Swap ${map.get(sel)?.name ?? ''} with ${p.name}` : `${p.name} — drag to the other team, or tap to choose`;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`${s.chip} ${s.teamChip} ${sel === id ? s.chipPicked : ''} ${dragging === id ? s.chipLifted : ''} ${swapTarget ? s.swapOk : ''} ${over ? s.dropOver : ''} ${shake === id ? s.chipShake : ''}`}
                    aria-pressed={sel === id}
                    aria-label={label}
                    data-drop=""
                    data-drop-player={id}
                    data-team-player={id}
                    onPointerDown={(e) => down(e, id, i)}
                    onPointerMove={move}
                    onPointerUp={up}
                    onPointerCancel={cancel}
                    onClick={(e) => tap(id, i, e.timeStamp)}
                  >
                    <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={30} outline={2} />
                    <span className={s.chipName}>{p.name}</span>
                  </button>
                );
              })}
              {target && sel && !drag ? (
                <button type="button" className={`${s.moveHere} ${moveOk ? '' : s.moveHereNo}`} onClick={() => (moveOk ? (onMove(sel), setSel(null)) : refuse(sel))}>
                  {moveOk ? `Move ${map.get(sel)?.name ?? ''} here` : 'Full — swap instead'}
                </button>
              ) : target && drag ? (
                <span className={`${s.dropHint} ${moveOk ? '' : s.moveHereNo}`}>{moveOk ? 'Drop here to move' : 'Full — drop on a player to swap'}</span>
              ) : null}
            </div>
          );
        })}
      </div>
      {drag ? (
        <span className={s.dragGhost} style={{ left: drag.x, top: drag.y }} aria-hidden="true">
          {map.get(drag.id)?.name ?? ''}
        </span>
      ) : null}
      <p className={s.teamMsg} role="status" aria-live="polite">
        {msg ?? ''}
      </p>
    </>
  );
}
