'use client';

import { GAME_EVENTS, LOBBY_EVENTS, type PublicPlayer } from '@board-batikh/shared';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChoiceSetting, SCOREBOARD_CHOICES_HALF } from '@/components/game/ChoiceSetting';
import { Countdown } from '@/components/game/Countdown';
import { PauseBanner, useOnce, type Emit } from '@/components/game/PhoneGame';
import { ScoreCheckButton } from '@/components/game/ScoreCheck';
import { TimerChip } from '@/components/game/Timer';
import { TimerSetting } from '@/components/game/TimerSetting';
import type { GameScreenView, PlayerEngine } from '@/components/game/types';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { COLS, coordOf, HuesTitle, idx, parseCoord, Pin, ROWS } from './HuesArt';
import type { HuesPlayerView } from './types';
import s from './hues.module.css';

type Send = (event: string, body?: Record<string, unknown>) => void;
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');
const hexOf = (board: string[], c: string | null | undefined) => {
  const p = parseCoord(c);
  return p ? board[idx(p.row, p.col)] : 'transparent';
};

function Dock({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={s.dock} data-game="hues">{children}</div>, document.body);
}

function Waiting({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className={s.waitBox}>
      <h2>{title}</h2>
      {sub ? <p>{sub}</p> : null}
      {children}
    </div>
  );
}

/**
 * The phone board (decisions.md §12): already zoomed in (big tappable squares), drag to move, pinch (or − / +) to
 * zoom, a mini-map shows where you are (tap it to jump). Tap a free square → it highlights (yellow ring drawn INSIDE
 * the square, never clipped) → Place ✓ in the dock. `taken` squares are blocked during regular placements.
 */
function ZoomBoard({
  board,
  markers,
  players,
  selected,
  onSelect,
  taken,
  target,
  center,
}: {
  board: string[];
  markers: { player: string; coord: string }[];
  players: PublicPlayer[];
  selected?: string | null;
  onSelect?: (coord: string) => void;
  taken?: Set<string>;
  target?: string | null;
  center?: string | null;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const LAB = 22;
  const [cell, setCell] = useState(46);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const [size, setSize] = useState({ w: 360, h: 420 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: boolean; startDist: number; startCell: number; last: { x: number; y: number } | null }>({ moved: false, startDist: 0, startCell: 46, last: null });
  const placed = useRef(false);
  const map = new Map(players.map((p) => [p.id, p]));
  const at = new Map(markers.map((m) => [m.coord, m.player]));
  const W = LAB + COLS * cell;
  const H = LAB + ROWS.length * cell;
  const clamp = (o: { x: number; y: number }, c = cell) => {
    const w = LAB + COLS * c;
    const h = LAB + ROWS.length * c;
    return { x: Math.min(0, Math.max(size.w - w, o.x)), y: Math.min(0, Math.max(size.h - h, o.y)) };
  };
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    // the whole board must be on screen when it appears (a small phone may still be scrolled from the last screen)
    el.scrollIntoView({ block: 'nearest' });
    return () => ro.disconnect();
  }, []);
  // initial view: centred on `center` (else the middle of the board), once the size is known
  useLayoutEffect(() => {
    if (placed.current || size.w < 50) return;
    placed.current = true;
    const p = parseCoord(center ?? 'H15')!;
    setOff(clamp({ x: size.w / 2 - (LAB + (p.col + 0.5) * cell), y: size.h / 2 - (LAB + (p.row + 0.5) * cell) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first sizing only
  }, [size.w, size.h]);
  const zoomTo = (c: number, fx = size.w / 2, fy = size.h / 2) => {
    const nc = Math.max(18, Math.min(84, c));
    const k = nc / cell;
    setCell(nc);
    setOff((o) => clamp({ x: fx - (fx - o.x) * k, y: fy - (fy - o.y) * k }, nc));
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onDown = (e: React.PointerEvent) => {
    try {
      wrap.current?.setPointerCapture(e.pointerId);
    } catch {
      /* not a capturable pointer (e.g. a synthetic one) — dragging still works inside the board */
    }
    pointers.current.set(e.pointerId, local(e));
    const pts = [...pointers.current.values()];
    gesture.current = { moved: pts.length > 1, startDist: pts.length > 1 ? Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y) : 0, startCell: cell, last: pts.length === 1 ? pts[0]! : null };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, local(e));
    const pts = [...pointers.current.values()];
    if (pts.length >= 2) {
      const d = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      if (gesture.current.startDist > 0) zoomTo((gesture.current.startCell * d) / gesture.current.startDist, (pts[0]!.x + pts[1]!.x) / 2, (pts[0]!.y + pts[1]!.y) / 2);
      gesture.current.moved = true;
      return;
    }
    const last = gesture.current.last;
    const p = pts[0]!;
    if (last) {
      const dx = p.x - last.x;
      const dy = p.y - last.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) gesture.current.moved = gesture.current.moved || Math.hypot(dx, dy) > 6;
      setOff((o) => clamp({ x: o.x + dx, y: o.y + dy }));
    }
    gesture.current.last = p;
  };
  const onUp = (e: React.PointerEvent) => {
    const p = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    if (!p || gesture.current.moved || pointers.current.size || !onSelect) return;
    const col = Math.floor((p.x - off.x - LAB) / cell);
    const row = Math.floor((p.y - off.y - LAB) / cell);
    if (row < 0 || row >= ROWS.length || col < 0 || col >= COLS) return;
    const coord = coordOf(row, col);
    if (taken?.has(coord)) return;
    onSelect(coord);
  };
  const view = { x: -off.x / W, y: -off.y / H, w: Math.min(1, size.w / W), h: Math.min(1, size.h / H) };
  const jump = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    setOff(clamp({ x: size.w / 2 - (LAB + fx * COLS * cell), y: size.h / 2 - (LAB + fy * ROWS.length * cell) }));
  };
  return (
    <>
      <div ref={wrap} className={s.zoomWrap} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} role="application" aria-label="Colour board — drag to move, pinch to zoom, tap a square">
        <div className={s.zoomInner} style={{ transform: `translate(${off.x}px, ${off.y}px)`, gridTemplateColumns: `${LAB}px repeat(${COLS}, ${cell}px)`, gridTemplateRows: `${LAB}px repeat(${ROWS.length}, ${cell}px)` }}>
          <span />
          {Array.from({ length: COLS }, (_, c) => (
            <b key={`c${c}`} className={s.zLab}>
              {c + 1}
            </b>
          ))}
          {ROWS.map((r, ri) => [
            <b key={`r${r}`} className={s.zLab}>
              {r}
            </b>,
            ...Array.from({ length: COLS }, (_, c) => {
              const coord = coordOf(ri, c);
              const who = at.get(coord);
              return (
                <span key={coord} data-coord={coord} className={`${s.zsq} ${taken?.has(coord) ? s.zsqTaken : ''} ${selected === coord ? s.zsqSel : ''} ${target === coord ? s.zsqTarget : ''}`} style={{ background: board[idx(ri, c)] }}>
                  {who ? <Pin player={map.get(who)} size={Math.round(cell * 0.8)} className={s.zPin} /> : null}
                </span>
              );
            }),
          ])}
        </div>
      </div>
      <div className={s.boardTools}>
        <p className={s.phoneSub}>
          Drag · pinch to zoom
          {taken ? <br /> : null}
          {taken ? 'Taken squares blocked' : null}
        </p>
        <span className={s.zoomBtns}>
          <button type="button" aria-label="Zoom out" onClick={() => zoomTo(cell / 1.35)}>
            −
          </button>
          <button type="button" aria-label="Zoom in" onClick={() => zoomTo(cell * 1.35)}>
            +
          </button>
        </span>
        <button type="button" className={s.mini} aria-label="Mini-map — tap to jump there" onClick={jump}>
          <span className={s.miniGrid} aria-hidden="true">
            {board.map((h, i) => (
              <i key={i} style={{ background: h }} />
            ))}
          </span>
          <span className={s.miniView} style={{ left: `${view.x * 100}%`, top: `${view.y * 100}%`, width: `${view.w * 100}%`, height: `${view.h * 100}%` }} />
        </button>
      </div>
    </>
  );
}

/**
 * Hues and Cues · phone (boards screens/hues/Hues-Phone-*). The 4 options and the target arrive ONLY on the cue
 * giver's phone (server view); placers send `place` (regular) or submit a hidden pick (tiebreak).
 */
export function HuesPhone({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const g = view.game?.game as HuesPlayerView | undefined;
  const engine = view.game?.engine;
  const [sel, setSel] = useState<string | null>(null);
  const { busy, mark } = useOnce(view.seq);
  if (!g || !engine) return null;
  const players = view.players;
  const me = view.you?.playerId ?? '';
  const send: Send = (event, body = {}) => emit(event, { ...body, phaseId: engine.phaseId });
  const ga = (action: Record<string, unknown>) => send(GAME_EVENTS.gameAction, { action });
  const paused = view.overlay.kind === 'paused';
  const finished = engine.finished ?? null;
  const stickerUrl = (view.game as { stickerUrl?: string | null } | undefined)?.stickerUrl ?? null;
  const giverName = nameOf(players, g.giver);
  const select = (c: string) => {
    setSel(c);
    ga({ type: 'highlight', coord: c });
  };
  const next = (label: string, extra?: ReactNode) =>
    engine.canNext ? (
      <Dock>
        {extra}
        <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.next))}>
          {label}
        </button>
      </Dock>
    ) : null;

  let body: ReactNode = null;
  if (finished) body = <PhoneEnd g={g} players={players} me={me} score={view.you?.score ?? 0} finished={finished} stickerUrl={stickerUrl} emit={emit} seq={view.seq} />;
  else if (g.stage === 'intro') {
    body = (
      <>
        <HuesTitle size={44} />
        <Waiting title={engine.canNext ? 'You’re the first cue giver' : 'Get ready'} sub={engine.canNext ? 'Read the rules on the big screen, then tap Begin.' : `${nameOf(players, g.order[0])} gives the first cue.`} />
        {next('Begin ▶')}
      </>
    );
  } else if ((g.stage === 'picking' || g.stage === 'tbPicking') && g.isGiver) {
    const pick = sel && g.options.includes(sel) ? sel : null;
    body = (
      <>
        <h1 className={`${s.phoneTitle} ${s.center}`}>You’re the cue giver</h1>
        <p className={`${s.phoneSub} ${s.center}`}>Pick one colour · keep it secret</p>
        <div className={s.options} role="radiogroup" aria-label="Your 4 colours">
          {g.options.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={pick === c} className={`${s.option} ${pick === c ? s.optionOn : ''}`} onClick={() => select(c)}>
              <span style={{ background: hexOf(g.board, c) }} />
              {c}
            </button>
          ))}
        </div>
        <p className={`${s.phoneSub} ${s.center}`}>Time runs out → your highlighted colour (or one of the 4) is used</p>
        <Dock>
          <button type="button" className={s.btnPrimary} disabled={!pick || busy || paused} onClick={() => (mark(), ga({ type: 'pick', coord: pick }))}>
            {pick ? `Use ${pick} ▶` : 'Pick a colour'}
          </button>
        </Dock>
      </>
    );
  } else if (g.stage === 'picking' || g.stage === 'tbPicking') {
    body = <Waiting title={`${giverName} is picking a colour…`} sub="Look at the big screen." />;
  } else if (g.stage === 'cue1' || g.stage === 'cue2' || g.stage === 'tbCue') {
    const two = g.stage === 'cue2';
    body = g.isGiver ? (
      <>
        <h1 className={`${s.phoneTitle} ${s.center}`}>{two ? 'Second cue' : 'Your cue'}</h1>
        <div className={s.swatch} style={{ background: hexOf(g.board, g.target) }} />
        <p className={`${s.phoneSub} ${s.center}`}>
          {g.target} · say {two ? 'up to 2 words' : '1 word'} out loud — no colour names, no lighter / darker
        </p>
        {next(
          'Clue given ✓',
          two && g.settings.allowSkip ? (
            <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), ga({ type: 'skipCue' }))}>
              Skip
            </button>
          ) : undefined,
        )}
      </>
    ) : (
      <Waiting title="Listen 👂" sub={`${giverName} says ${two ? 'up to 2 words' : '1 word'}…`} />
    );
  } else if (g.stage === 'place1' || g.stage === 'place2') {
    const taken = new Set(g.markers.map((m) => m.coord));
    const mine = sel && !taken.has(sel) ? sel : null;
    body = g.isPlacer ? (
      <>
        <div className={s.phoneHead}>
          <span className={s.phoneTitle} style={{ fontSize: 24 }}>
            Your turn
          </span>
          <TimerChip timer={view.timer} receivedAt={receivedAt} />
        </div>
        <ZoomBoard board={g.board} markers={g.markers} players={players} selected={mine} onSelect={select} taken={taken} center={g.markers[g.markers.length - 1]?.coord ?? null} />
        <Dock>
          <span className={s.dockSwatch} style={{ background: mine ? hexOf(g.board, mine) : '#2a2a2e' }} />
          <button type="button" className={s.btnPrimary} disabled={!mine || busy || paused} onClick={() => (mark(), ga({ type: 'place', coord: mine }))}>
            {mine ? `Place on ${mine} ✓` : 'Tap a free square'}
          </button>
        </Dock>
      </>
    ) : (
      <>
        <p className={`${s.phoneSub} ${s.center}`}>
          {nameOf(players, g.placer)} is placing… {g.isGiver ? `· your colour: ${g.target}` : ''}
        </p>
        <ZoomBoard board={g.board} markers={g.markers} players={players} target={g.isGiver ? g.target : null} center={g.isGiver ? g.target : (g.markers[g.markers.length - 1]?.coord ?? null)} />
      </>
    );
  } else if (g.stage === 'reveal') {
    body = (
      <>
        <div className={s.waitBox}>
          <p className={s.label}>{g.isGiver ? 'As cue giver' : 'This turn'}</p>
          <b className={s.bigScore}>+{g.myPoints ?? 0}</b>
          <p>
            The colour was {g.target} · score {view.you?.score ?? 0}
          </p>
        </div>
        <div className={s.swatch} style={{ background: hexOf(g.board, g.target) }} />
        {next(g.order.length * g.settings.rotations > g.round ? 'Next round ▶' : 'Next ▶', <ScoreCheckButton can={g.canScoreCheck} open={g.scoreCheckOpen} onToggle={(open) => ga({ type: 'scoreCheck', open })} className={s.btnGhost} disabled={busy} />)}
      </>
    );
  } else if (g.stage === 'scoreboard') {
    body = (
      <>
        <Waiting title={`Score: ${view.you?.score ?? 0}`} sub="Standings on the big screen · the next round starts by itself" />
        {next('Continue ▶')}
      </>
    );
  } else if (g.stage === 'tbPlace') {
    const tb = g.tiebreak;
    const mySub = (engine.yourSubmission as { coord?: string } | undefined)?.coord ?? null;
    body = tb?.amTied ? (
      engine.submitted ? (
        <Waiting title="Locked in ✓" sub={`Your hidden marker: ${mySub ?? ''} — revealed together`} />
      ) : (
        <>
          <div className={s.phoneHead}>
            <span className={s.phoneTitle} style={{ fontSize: 24 }}>
              Tiebreaker
            </span>
            <TimerChip timer={view.timer} receivedAt={receivedAt} />
          </div>
          <p className={s.phoneSub}>Place ONE hidden marker · the same square as someone else is allowed</p>
          <ZoomBoard board={g.board} markers={[]} players={players} selected={sel} onSelect={(c) => setSel(c)} />
          <Dock>
            <span className={s.dockSwatch} style={{ background: sel ? hexOf(g.board, sel) : '#2a2a2e' }} />
            <button type="button" className={s.btnPrimary} disabled={!sel || busy || paused} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { coord: sel } }))}>
              {sel ? `Lock in ${sel} ✓` : 'Tap a square'}
            </button>
          </Dock>
        </>
      )
    ) : (
      <Waiting title="Tiebreaker!" sub={`${g.tied.map((id) => nameOf(players, id)).join(' & ')} are placing hidden markers…`} />
    );
  } else if (g.stage === 'tbReveal') {
    const w = g.tiebreak?.winners ?? [];
    body = (
      <>
        <Waiting title={w.includes(me) ? 'You were closest!' : 'Closest wins'} sub="Look at the big screen." />
        {next('Next ▶')}
      </>
    );
  }

  const showTimer = !finished && !(g.stage === 'place1' || g.stage === 'place2' || g.stage === 'tbPlace') && view.timer.kind !== 'none' && g.isGiver;
  return (
    <div className={s.phone}>
      <PauseBanner view={view} receivedAt={receivedAt} onResume={() => emit(GAME_EVENTS.resume, {})} />
      {showTimer ? (
        <div className={s.phoneHead}>
          <span className={s.label}>Cue giver</span>
          <TimerChip timer={view.timer} receivedAt={receivedAt} />
        </div>
      ) : null}
      <div key={`${g.stage}:${g.round}:${g.placer ?? ''}`} className="bb-phone-enter" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {body}
      </div>
      {view.overlay.kind === 'countdown' ? <Countdown endsAt={view.overlay.endsAt} serverNow={view.overlay.serverNow} receivedAt={receivedAt} size="phone" /> : null}
    </div>
  );
}

function PhoneEnd({ g, players, me, score, finished, stickerUrl, emit, seq }: { g: HuesPlayerView; players: PublicPlayer[]; me: string; score: number; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null; emit: Emit; seq: number }) {
  const { busy, mark } = useOnce(seq);
  const won = finished.winners.includes(me) && !finished.cancelled;
  const mine = players.find((p) => p.id === me);
  const sticker = photoSrc(stickerUrl);
  const best = [...g.myRounds].sort((a, b) => b.points - a.points)[0];
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
        <span style={{ position: 'relative', display: 'inline-flex' }}>
          <Pin player={mine} size={110} />
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
          {won && sticker ? <img src={sticker} alt="Hues and Cues sticker" style={{ position: 'absolute', right: -40, bottom: -6, width: 64, height: 64, objectFit: 'contain' }} /> : null}
        </span>
        {won ? <p className={s.label}>You won</p> : null}
        <h1 className={s.phoneTitle}>{finished.cancelled ? 'Game cancelled' : won ? 'Hues and Cues' : `${finished.winners.map((id) => nameOf(players, id)).join(' & ') || 'Nobody'} won`}</h1>
        <p className={s.phoneSub}>
          {score} points{won ? ' · the sticker is yours' : ''}
          {best ? ` · best turn +${best.points}` : ''}
        </p>
      </div>
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), emit(GAME_EVENTS.backToMenu, {}))}>
          Back to menu
        </button>
      </Dock>
    </>
  );
}

/** Phone · Hues setup: rotations, timers, skip, scoreboard, example. Others wait. */
export function HuesSetupPhone({ setup, isOwner, ownerName, canStartNow, players, emit }: { setup: HerdSetupView; isOwner: boolean; ownerName: string; canStartNow: boolean; players: PublicPlayer[]; emit: Emit }) {
  const st = setup.settings as Record<string, unknown>;
  const [starting, setStarting] = useState(false);
  const sent = useRef<Record<string, { v: unknown } | undefined>>({});
  if (!isOwner) {
    return (
      <div className={s.phone}>
        <Waiting title={`${ownerName} is setting up Hues and Cues…`} sub="Look at the big screen. Your phone switches when the game starts.">
          <div className={s.whoGrid}>
            {players.map((p) => (
              <Avatar key={p.id} name={p.name} color={p.color} photoUrl={p.photoUrl} size={46} outline={3} muted={!p.connected} />
            ))}
          </div>
        </Waiting>
      </div>
    );
  }
  const set = (key: string, value: unknown) => {
    const mine = { v: value };
    sent.current[key] = mine;
    setTimeout(() => {
      if (sent.current[key] === mine) sent.current[key] = undefined;
    }, 2000);
    emit(LOBBY_EVENTS.changeSetting, { key, value });
  };
  const current = (key: string) => {
    const p = sent.current[key];
    return p && p.v !== st[key] ? p.v : st[key];
  };
  const theme = { row: s.settingRow, stepBtn: s.stepBtn, noLimit: s.noLimitBtn, noLimitOn: s.noLimitOn };
  const startOnce = (event: string) => {
    setStarting(true);
    emit(event, {});
    setTimeout(() => setStarting(false), 1500);
  };
  const flip = (e: { currentTarget: HTMLButtonElement }) => {
    const key = e.currentTarget.dataset.key!;
    set(key, key === 'allowEdits' ? !setup.allowEdits : !st[key]);
  };
  const tooFew = !!(setup as { tooFew?: boolean }).tooFew;
  const n = (setup as { participants?: number }).participants ?? players.length;
  return (
    <div className={s.phone}>
      <div className={s.phoneHead}>
        <button type="button" className={s.btnGhost} style={{ flex: 'none', width: 46, minHeight: 46, padding: 0 }} aria-label="Back to the menu" onClick={() => emit(LOBBY_EVENTS.backFromSetup, {})}>
          ‹
        </button>
        <h1 className={s.phoneTitle}>Hues and Cues</h1>
      </div>
      {tooFew ? <p className={s.notice}>Hues and Cues needs at least 3 players ({n} here).</p> : null}
      <div className={s.panel}>
        <ChoiceSetting label="Game length" value={st.rotations} options={[[1, 'Everyone gives 1 cue'], [2, 'Everyone gives 2'], [3, 'Everyone gives 3']]} onSet={(v) => set('rotations', Number(v))} hint={`Default for ${n} players: ${n <= 6 ? 2 : 1}`} />
        <ChoiceSetting label="Scoreboard" value={st.scoreboardEvery} options={SCOREBOARD_CHOICES_HALF} onSet={(v) => set('scoreboardEvery', v)} />
      </div>
      <div className={s.panel}>
        <p className={s.label}>Timers</p>
        <TimerSetting label="Colour pick" value={st.pickSeconds} min={10} max={120} step={5} fallback={30} latest={() => current('pickSeconds')} onSet={(v) => set('pickSeconds', v)} theme={theme} />
        <TimerSetting label="Placement (each)" value={st.placeSeconds} min={5} max={120} step={5} fallback={20} latest={() => current('placeSeconds')} onSet={(v) => set('placeSeconds', v)} theme={theme} />
        <div className={s.settingRow}>
          <span>Allow skipping the second cue</span>
          <button type="button" role="switch" aria-checked={!!st.allowSkip} aria-label="Allow skipping the second cue" data-key="allowSkip" className={`${s.sw} ${st.allowSkip ? s.swOn : ''}`} onClick={flip} />
        </div>
        <div className={s.settingRow}>
          <span>Show example</span>
          <button type="button" role="switch" aria-checked={!!st.showExample} aria-label="Show example" data-key="showExample" className={`${s.sw} ${st.showExample ? s.swOn : ''}`} onClick={flip} />
        </div>
      </div>
      <Dock>
        {canStartNow ? (
          <button type="button" className={s.btnGhost} disabled={starting || tooFew} onClick={() => startOnce(LOBBY_EVENTS.startNow)}>
            Start now
          </button>
        ) : null}
        <button type="button" className={s.btnPrimary} disabled={starting || tooFew} onClick={() => startOnce(LOBBY_EVENTS.start)}>
          Start ▶
        </button>
      </Dock>
    </div>
  );
}
