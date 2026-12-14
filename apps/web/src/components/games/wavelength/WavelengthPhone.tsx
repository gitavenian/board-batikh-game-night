'use client';

import { GAME_EVENTS, LOBBY_EVENTS, type PublicPlayer } from '@board-batikh/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Countdown } from '@/components/game/Countdown';
import { PauseBanner, useOnce, type Emit } from '@/components/game/PhoneGame';
import { TimerChip } from '@/components/game/Timer';
import { TimerSetting } from '@/components/game/TimerSetting';
import type { GameScreenView, PlayerEngine } from '@/components/game/types';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { Dial, WAVE } from './WaveArt';
import type { WavePlayerView } from './types';
import { useFinalHold } from './useFinalHold';
import s from './wave.module.css';

type Send = (event: string, body?: Record<string, unknown>) => void;
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : 'Someone');
const ZONE: Record<number, string> = { 4: 'Blue zone!', 3: 'Orange zone!', 2: 'Yellow zone!', 0: 'Outside' };

function Dock({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={s.dock} data-game="wavelength">{children}</div>, document.body);
}
function Wait({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className={s.card}>
      <b>{title}</b>
      {sub ? <span style={{ fontWeight: 700 }}>{sub}</span> : null}
    </div>
  );
}

/**
 * The phone dial: a simple left-right slider (ux-ui.md) on the PHYSICAL axis — left end 0 on the left, right end 100
 * on the right, also for Arabic (dir only changes the text). `onMove` is throttled (live needle on the projector).
 */
function Slider({ value, left, right, onMove, onEnd, disabled }: { value: number; left: string; right: string; onMove?: (v: number) => void; onEnd?: (v: number) => void; disabled?: boolean }) {
  const [v, setV] = useState(value);
  const last = useRef(0);
  return (
    <div dir="ltr">
      <div className={s.slider}>
        <input
          type="range"
          min={0}
          max={100}
          step={0.1}
          value={v}
          disabled={disabled}
          aria-label={`Dial: ${left} to ${right}`}
          onChange={(e) => {
            const n = Number(e.target.value);
            setV(n);
            const now = Date.now();
            if (onMove && now - last.current > 120) {
              last.current = now;
              onMove(n);
            }
          }}
          onPointerUp={() => onEnd?.(v)}
          onKeyUp={() => onEnd?.(v)}
        />
      </div>
      <div className={s.sliderEnds}>
        <span>← {left}</span>
        <span>{right} →</span>
      </div>
    </div>
  );
}

function ArToggle({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <button type="button" className={s.translate} aria-pressed={on} onClick={() => set(!on)}>
      {on ? 'English' : 'عربي'}
    </button>
  );
}

/**
 * Wavelength · phone (boards screens/wave/Wave-Phone-*). The target arrives ONLY on the psychic's phone (server
 * view) until the reveal; mirror-round clues and needles only on the own team's phones.
 */
export function WavelengthPhone({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const g = view.game?.game as WavePlayerView | undefined;
  const engine = view.game?.engine;
  const [sel, setSel] = useState<string | null>(null);
  const [ar, setAr] = useState(false);
  const [ends, setEnds] = useState({ left: '', right: '' });
  const [clue, setClue] = useState('');
  const [warmPos, setWarmPos] = useState(50);
  const [spinAnim, setSpinAnim] = useState(false);
  const { busy, mark } = useOnce(view.seq);
  // WL-RESULT-01: the last scored turn stays on the phone (like the projector) before YOUR TEAM WON / GAME OVER
  const fin = view.game?.engine?.finished ?? null;
  const gv = view.game?.game as WavePlayerView | undefined;
  const finalHold = useFinalHold(!!fin && !fin.cancelled && gv?.stage === 'result', `t${gv?.turn ?? 0}`, (gv?.settings.finalHold ?? 6) * 1000);
  useEffect(() => {
    if (!spinAnim) return;
    const t = setTimeout(() => setSpinAnim(false), 2000); // the 2 s spin animation, then the target
    return () => clearTimeout(t);
  }, [spinAnim]);
  if (!g || !engine) return null;
  const players = view.players;
  const me = view.you?.playerId ?? '';
  const send: Send = (event, body = {}) => emit(event, { ...body, phaseId: engine.phaseId });
  const ga = (action: Record<string, unknown>) => send(GAME_EVENTS.gameAction, { action });
  const paused = view.overlay.kind === 'paused';
  const finished = engine.finished ?? null;
  const myTeam = g.myTeam;
  const teamName = myTeam === null ? '' : (g.teams[myTeam]?.name ?? '');
  const onActive = myTeam === g.active;
  const psy = nameOf(players, g.psychic);
  const sp = g.spectrum;
  const L = (x: { left: string; leftAr?: string | null }) => (ar && x.leftAr ? x.leftAr : x.left);
  const Rr = (x: { right: string; rightAr?: string | null }) => (ar && x.rightAr ? x.rightAr : x.right);
  const stickerUrl = (view.game as { stickerUrl?: string | null } | undefined)?.stickerUrl ?? null;
  let body: ReactNode = null;
  let dock: ReactNode = null;

  if (finished && !finalHold) body = <PhoneEnd g={g} players={players} me={me} finished={finished} stickerUrl={stickerUrl} emit={emit} seq={view.seq} />;
  else
    switch (g.stage) {
      case 'intro':
        body = <Wait title="Wavelength" sub={`You’re on team ${teamName}. Read the rules on the big screen.`} />;
        dock = engine.canNext ? (
          <button type="button" className={s.btnRed} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.next))}>
            Begin ▶
          </button>
        ) : null;
        break;
      case 'warmup': {
        const w = g.warm!;
        body = engine.submitted ? (
          <Wait title="Locked in ✓" sub="Waiting for the others · no talking" />
        ) : (
          <>
            <h2 className={s.phoneTitle}>Warm-up · no talking</h2>
            {w.leftAr || w.clueAr ? <ArToggle on={ar} set={setAr} /> : null}
            <div className={s.card}>
              <small>Clue</small>
              <b dir={ar && w.clueAr ? 'rtl' : w.dir}>“{ar && w.clueAr ? w.clueAr : w.clue}”</b>
            </div>
            <Slider value={50} left={L(w)} right={Rr(w)} onMove={setWarmPos} onEnd={setWarmPos} />
          </>
        );
        dock = engine.submitted ? null : (
          <button type="button" className={s.btnRed} disabled={busy || paused} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { pos: warmPos } }))}>
            Lock in
          </button>
        );
        break;
      }
      case 'warmReveal': {
        const w = g.warm!;
        const d = w.myPick !== null && w.target !== null ? Math.abs(w.myPick - w.target) : null;
        body = <Wait title={w.closest === me ? 'You were closest!' : d !== null ? `You were ${d.toFixed(1)} away` : 'No needle this time'} sub={`${g.teams[w.starterTeam ?? 0]?.name} starts`} />;
        dock = engine.canNext ? (
          <button type="button" className={s.btnRed} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.next))}>
            Next ▶
          </button>
        ) : null;
        break;
      }
      case 'choosing':
        if (g.isPsychic) {
          const anyAr = g.options.some((o) => o.leftAr);
          body = (
            <>
              <h2 className={s.phoneTitle}>You’re the psychic</h2>
              <p className={s.phoneSub}>Pick a spectrum (no time limit)</p>
              {anyAr ? <ArToggle on={ar} set={setAr} /> : null}
              <div className={s.optList} role="radiogroup" aria-label="Spectrum options">
                {g.options.map((o) => (
                  <button key={o.drawId} type="button" role="radio" aria-checked={sel === o.drawId} className={`${s.option} ${sel === o.drawId ? s.optionOn : ''}`} onClick={() => setSel(o.drawId)} dir="ltr">
                    <span dir={o.dir}>← {L(o)}</span>
                    <span dir={o.dir}>{Rr(o)} →</span>
                  </button>
                ))}
              </div>
            </>
          );
          dock = (
            <>
              <button type="button" className={s.btnCream} disabled={busy} onClick={() => (mark(), ga({ type: 'write' }))}>
                Write your own
              </button>
              <button type="button" className={s.btnRed} disabled={busy || !sel || !g.options.some((o) => o.drawId === sel)} onClick={() => (mark(), ga({ type: 'pick', drawId: sel }))}>
                Use it ▶
              </button>
            </>
          );
        } else body = <Wait title={`${psy} is choosing a spectrum…`} sub={onActive ? 'Your team plays this turn' : `${g.teams[g.active]?.name} plays this turn`} />;
        break;
      case 'writing':
        if (g.isPsychic) {
          body = (
            <>
              <h2 className={s.phoneTitle}>Write your spectrum</h2>
              <div className={s.panelP}>
                <p className={s.label}>Left end</p>
                <input className={s.input} dir="auto" maxLength={40} value={ends.left} onChange={(e) => setEnds({ ...ends, left: e.target.value })} aria-label="Left end" />
                <p className={s.label} style={{ marginTop: 10 }}>
                  Right end
                </p>
                <input className={s.input} dir="auto" maxLength={40} value={ends.right} onChange={(e) => setEnds({ ...ends, right: e.target.value })} aria-label="Right end" />
                <button type="button" className={s.translate} style={{ marginTop: 10 }} onClick={() => setEnds({ ...ends, right: `${ends.right}{player}` })}>
                  ＋ Add player
                </button>
              </div>
            </>
          );
          dock = (
            <button type="button" className={s.btnRed} disabled={busy || paused || !ends.left.trim() || !ends.right.trim()} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { left: ends.left, right: ends.right } }))}>
              Use it ▶
            </button>
          );
        } else body = <Wait title={`${psy} is writing a spectrum…`} />;
        break;
      case 'spin':
        if (g.isPsychic) {
          body = (
            <>
              <h2 className={s.phoneTitle}>Spin for the target</h2>
              <div className={s.mini}>
                <Dial width={330} cover="closed" />
              </div>
              {sp ? (
                <p className={s.phoneSub} dir="ltr">
                  ← {L(sp)} · {Rr(sp)} →
                </p>
              ) : null}
            </>
          );
          dock = (
            <button type="button" className={s.btnRed} disabled={busy} onClick={() => (mark(), setSpinAnim(true), ga({ type: 'spin' }))}>
              Spin
            </button>
          );
        } else body = <Wait title={`${psy} is spinning…`} />;
        break;
      case 'clue':
        if (g.isPsychic) {
          body = (
            <>
              <h2 className={s.phoneTitle}>{spinAnim ? 'Spinning…' : 'Your target'}</h2>
              <div className={s.mini}>{spinAnim ? <Dial width={330} cover="closed" spinning /> : <Dial width={330} cover="open" target={g.target} />}</div>
              {sp ? (
                <p className={s.phoneSub} dir="ltr">
                  ← {L(sp)} · {Rr(sp)} →
                </p>
              ) : null}
              <p className={s.phoneSub}>Think of a clue and say it out loud — then tap Clue given</p>
            </>
          );
          dock = engine.canNext ? (
            <button type="button" className={s.btnRed} disabled={busy || spinAnim} onClick={() => (mark(), send(GAME_EVENTS.next))}>
              Clue given ✓
            </button>
          ) : null;
        } else body = <Wait title={onActive ? `Listen to ${psy}’s clue` : `${g.teams[g.active]?.name} is guessing…`} sub={onActive ? 'Then claim the dial' : 'Get ready for ← / →'} />;
        break;
      case 'dial':
        if (g.isHolder && sp) {
          body = (
            <>
              <h2 className={s.phoneTitle}>You have the dial</h2>
              <p className={s.phoneSub}>Your team argues · you move it</p>
              <Slider value={g.needle ?? 50} left={L(sp)} right={Rr(sp)} onMove={(v) => ga({ type: 'move', pos: v })} onEnd={(v) => ga({ type: 'move', pos: v })} />
              <p className={s.phoneSub}>The big dial on the screen moves with you</p>
            </>
          );
          dock = (
            <>
              <button type="button" className={s.btnCream} disabled={busy} onClick={() => (mark(), ga({ type: 'release' }))}>
                Hand back
              </button>
              <button type="button" className={s.btnRed} disabled={busy || paused} onClick={() => (mark(), ga({ type: 'lock' }))}>
                Lock in
              </button>
            </>
          );
        } else if (g.isPsychic) {
          body = (
            <>
              <h2 className={s.phoneTitle}>Your team is turning the dial</h2>
              <div className={s.mini}>
                <Dial width={330} cover="open" target={g.target} needle={g.needle} />
              </div>
            </>
          );
        } else if (onActive) {
          body = (
            <>
              <h2 className={s.phoneTitle}>{g.holder ? `${nameOf(players, g.holder)} has the dial` : 'Who holds the dial?'}</h2>
              <div className={s.mini}>
                <Dial width={330} cover="closed" needle={g.needle} />
              </div>
            </>
          );
          dock = g.holder ? null : (
            <button type="button" className={s.btnYellow} disabled={busy} onClick={() => (mark(), ga({ type: 'claim' }))}>
              I’ll hold the dial
            </button>
          );
        } else
          body = (
            <>
              <h2 className={s.phoneTitle}>{g.teams[g.active]?.name} is turning…</h2>
              <div className={s.mini}>
                <Dial width={330} cover="closed" needle={g.needle} />
              </div>
              <p className={s.phoneSub}>Get ready: left or right?</p>
            </>
          );
        break;
      case 'leftright':
        if (myTeam !== null && !onActive) {
          body = (
            <>
              <h2 className={s.phoneTitle}>Left or right?</h2>
              <p className={s.phoneSub}>Is the target left or right of {g.teams[g.active]?.name}’s needle? One tap for the team.</p>
              <div className={s.mini}>
                <Dial width={330} cover="closed" needle={g.needle} />
              </div>
            </>
          );
          dock = (
            <>
              <button type="button" className={s.btnCream} disabled={busy} onClick={() => (mark(), ga({ type: 'side', side: 'left' }))}>
                ← Left
              </button>
              <button type="button" className={s.btnCream} disabled={busy} onClick={() => (mark(), ga({ type: 'side', side: 'right' }))}>
                Right →
              </button>
            </>
          );
        } else body = <Wait title={`Waiting for ${g.teams[g.active === 0 ? 1 : 0]?.name}`} sub="Left or right?" />;
        break;
      case 'awaitReveal':
        body = g.isPsychic ? <Wait title="Ready?" sub={g.side ? `${nameOf(players, g.side.by)} picked ${g.side.side}` : 'Open the cover'} /> : <Wait title={`Waiting for ${psy} to reveal…`} />;
        dock = g.isPsychic ? (
          <button type="button" className={s.btnRed} disabled={busy} onClick={() => (mark(), ga({ type: 'reveal' }))}>
            Reveal
          </button>
        ) : null;
        break;
      case 'result': {
        const pts = g.points ?? [0, 0];
        const mine = myTeam === null ? 0 : pts[myTeam];
        body = (
          <div className={s.result}>
            <span className={s.scoreCircle}>+{mine}</span>
            <h2 className={s.phoneTitle}>{onActive ? ZONE[g.zone ?? 0] : g.side ? (mine ? 'Right side ✓' : 'Wrong side') : 'No guess this turn'}</h2>
            {finalHold ? <p className={s.phoneSub}>Final turn! Look at the big screen…</p> : null}
          </div>
        );
        dock = engine.canNext && !finished ? (
          <button type="button" className={s.btnRed} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.next))}>
            Next turn ▶
          </button>
        ) : null;
        break;
      }
      case 'mirrorIntro': {
        const m = g.mirror!;
        const mineP = myTeam !== null ? m.psychics[myTeam] : null;
        body = <Wait title="TIE · Mirror round" sub={mineP ? `${nameOf(players, mineP)} is your team’s psychic` : 'Tap to be your team’s psychic (first tap)'} />;
        dock = mineP ? null : (
          <button type="button" className={s.btnYellow} disabled={busy} onClick={() => (mark(), ga({ type: 'claimPsychic' }))}>
            I’ll be the psychic
          </button>
        );
        break;
      }
      case 'mirrorClue': {
        const m = g.mirror!;
        if (m.amPsychic && !engine.submitted) {
          body = (
            <>
              <h2 className={s.phoneTitle}>Type a clue for your team</h2>
              <div className={s.mini}>
                <Dial width={330} cover="open" target={m.target} />
              </div>
              <p className={s.phoneSub} dir="ltr">
                ← {L(m.spectrum)} · {Rr(m.spectrum)} →
              </p>
              <textarea className={`${s.input} ${s.textarea}`} dir="auto" maxLength={60} value={clue} onChange={(e) => setClue(e.target.value)} aria-label="Your clue" />
            </>
          );
          dock = (
            <button type="button" className={s.btnRed} disabled={busy || paused || !clue.trim()} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { clue } }))}>
              Send ▶
            </button>
          );
        } else body = <Wait title={m.amPsychic ? 'Clue sent ✓' : 'Your psychic is writing…'} />;
        break;
      }
      case 'mirrorDial': {
        const m = g.mirror!;
        body = (
          <>
            <div className={s.card}>
              <small>Your team’s clue</small>
              <b dir="auto">“{m.myClue ?? '…'}”</b>
            </div>
            {m.myLocked ? (
              <Wait title="Locked in ✓" sub={m.otherLocked ? 'Revealing…' : 'Waiting for the other team'} />
            ) : m.myHolder === me ? (
              <Slider value={m.myNeedle ?? 50} left={L(m.spectrum)} right={Rr(m.spectrum)} onMove={(v) => ga({ type: 'move', pos: v })} onEnd={(v) => ga({ type: 'move', pos: v })} />
            ) : m.amPsychic ? (
              <Wait title="Your team is setting the dial" sub="In secret" />
            ) : (
              <Wait title={m.myHolder ? `${nameOf(players, m.myHolder)} has your dial` : 'Who holds your dial?'} sub="Secret — the other team can’t see it" />
            )}
          </>
        );
        if (!m.myLocked && m.myHolder === me)
          dock = (
            <>
              <button type="button" className={s.btnCream} disabled={busy} onClick={() => (mark(), ga({ type: 'release' }))}>
                Hand back
              </button>
              <button type="button" className={s.btnRed} disabled={busy || paused} onClick={() => (mark(), ga({ type: 'lock' }))}>
                Lock in
              </button>
            </>
          );
        else if (!m.myLocked && !m.myHolder && !m.amPsychic)
          dock = (
            <button type="button" className={s.btnYellow} disabled={busy} onClick={() => (mark(), ga({ type: 'claim' }))}>
              I’ll hold the dial
            </button>
          );
        break;
      }
      case 'mirrorReveal': {
        const m = g.mirror!;
        body = <Wait title={m.winner === myTeam ? 'Your team was closer!' : 'The other team was closer'} sub="Look at the big screen" />;
        dock = engine.canNext ? (
          <button type="button" className={s.btnRed} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.next))}>
            Next ▶
          </button>
        ) : null;
        break;
      }
    }

  const timed = ['warmup', 'writing', 'clue', 'dial', 'mirrorClue', 'mirrorDial'].includes(g.stage) && view.timer.kind !== 'none';
  return (
    <div className={s.phone}>
      <PauseBanner view={view} receivedAt={receivedAt} onResume={() => emit(GAME_EVENTS.resume, {})} />
      {!finished || finalHold ? (
        <div className={s.phoneHead}>
          {myTeam !== null ? (
            <span className={s.teamTag} style={{ background: WAVE.team[myTeam] }}>
              Team {teamName}
            </span>
          ) : (
            <span />
          )}
          {timed ? <TimerChip timer={view.timer} receivedAt={receivedAt} /> : null}
        </div>
      ) : null}
      <div key={`${g.stage}:${g.turn}`} className="bb-phone-enter" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {body}
      </div>
      {dock ? <Dock>{dock}</Dock> : null}
      {view.overlay.kind === 'countdown' ? <Countdown endsAt={view.overlay.endsAt} serverNow={view.overlay.serverNow} receivedAt={receivedAt} size="phone" /> : null}
    </div>
  );
}

function PhoneEnd({ g, players, me, finished, stickerUrl, emit, seq }: { g: WavePlayerView; players: PublicPlayer[]; me: string; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null; emit: Emit; seq: number }) {
  const { busy, mark } = useOnce(seq);
  const won = finished.winners.includes(me) && !finished.cancelled;
  const sticker = photoSrc(stickerUrl);
  const mine = players.find((p) => p.id === me);
  return (
    <>
      <div className={s.result}>
        <span style={{ position: 'relative', display: 'inline-flex' }}>
          {mine ? <Avatar name={mine.name} color={mine.color} photoUrl={mine.photoUrl} size={110} outline={5} /> : null}
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
          {won && sticker ? <img src={sticker} alt="Wavelength sticker" style={{ position: 'absolute', right: -40, bottom: -6, width: 64, height: 64, objectFit: 'contain' }} /> : null}
        </span>
        <h1 className={s.phoneTitle}>{finished.cancelled ? 'Game cancelled' : won ? 'YOUR TEAM WON' : 'GAME OVER'}</h1>
      </div>
      {g.myTurns.length ? (
        <div className={s.card}>
          <small>Your turn{g.myTurns.length > 1 ? 's' : ''} as psychic</small>
          {g.myTurns.map((t) => (
            <span key={t.turn} style={{ display: 'block', fontWeight: 800 }}>
              {t.left} ↔ {t.right} · +{t.zone} {ZONE[t.zone]?.replace('!', '').toLowerCase()}
            </span>
          ))}
        </div>
      ) : null}
      {g.mySide.length ? (
        <p className={s.phoneSub}>
          Your left/right guesses: {g.mySide.filter((x) => x.point).length} of {g.mySide.length} right
        </p>
      ) : null}
      <Dock>
        <button type="button" className={s.btnRed} disabled={busy} onClick={() => (mark(), emit(GAME_EVENTS.backToMenu, {}))}>
          Back to menu
        </button>
      </Dock>
    </>
  );
}

/** Phone · Wavelength setup: packs, rules, TEAMS (two names + tap to move + Shuffle). Others wait. */
export function WavelengthSetupPhone({ setup, isOwner, ownerName, canStartNow, players, emit }: { setup: HerdSetupView; isOwner: boolean; ownerName: string; canStartNow: boolean; players: PublicPlayer[]; emit: Emit }) {
  const st = setup.settings as Record<string, unknown>;
  const [starting, setStarting] = useState(false);
  const [names, setNames] = useState<[string | null, string | null]>([null, null]);
  const sent = useRef<Record<string, { v: unknown } | undefined>>({});
  const map = new Map(players.map((p) => [p.id, p]));
  const x = setup as HerdSetupView & { teams?: { name: string; members: string[] }[] | null; teamIssue?: string | null; tooFew?: boolean; participants?: number };
  const teams = x.teams ?? [];
  if (!isOwner) {
    return (
      <div className={s.phone}>
        <Wait title={`${ownerName} is setting up Wavelength…`} sub="Look at the big screen — the teams are made on their phone." />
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
  const chosen = new Set((setup.packs ?? []).map((p) => p.pack));
  const togglePack = (id: string) => {
    const next = chosen.has(id) ? [...chosen].filter((p) => p !== id) : [...chosen, id];
    emit(LOBBY_EVENTS.changeSetting, { key: 'packs', value: next.map((pack) => ({ pack })) });
  };
  const stepper = (key: string, label: string, step: number, min: number, max: number) => (
    <div className={s.settingRow}>
      <span>{label}</span>
      <span className={s.stepper}>
        <button type="button" className={s.stepBtn} aria-label={`Less ${label}`} disabled={Number(st[key]) <= min} onClick={() => set(key, Math.max(min, Number(st[key]) - step))}>
          −
        </button>
        <b style={{ minWidth: 32, textAlign: 'center' }}>{String(st[key])}</b>
        <button type="button" className={s.stepBtn} aria-label={`More ${label}`} disabled={Number(st[key]) >= max} onClick={() => set(key, Math.min(max, Number(st[key]) + step))}>
          +
        </button>
      </span>
    </div>
  );
  const flip = (e: { currentTarget: HTMLButtonElement }) => {
    const key = e.currentTarget.dataset.key!;
    set(key, key === 'allowEdits' ? !setup.allowEdits : !st[key]);
  };
  const startOnce = (event: string) => {
    setStarting(true);
    emit(event, {});
    setTimeout(() => setStarting(false), 1500);
  };
  const ISSUE: Record<string, string> = { teamNameMissing: 'Type both team names', teamNameInvalid: 'Team names: up to 24 characters, no emojis', teamNamesSame: 'The two teams need different names', teamTooSmall: 'Each team needs at least 2 players', teamsMissing: 'Make the teams' };
  const blocked = !!x.tooFew || !!x.teamIssue || !chosen.size;
  return (
    <div className={s.phone}>
      <div className={s.phoneHead}>
        <button type="button" className={s.btnCream} style={{ flex: 'none', width: 48, minHeight: 48, padding: 0 }} aria-label="Back to the menu" onClick={() => emit(LOBBY_EVENTS.backFromSetup, {})}>
          ‹
        </button>
        <h1 className={s.phoneTitle}>Wavelength</h1>
        <span />
      </div>
      {x.tooFew ? <p className={s.notice}>Wavelength needs at least 4 players ({x.participants ?? players.length} here).</p> : null}
      <div className={s.panelP}>
        <p className={s.label}>Spectrum packs</p>
        {setup.packOptions.map((p) => (
          <label key={p.id} className={s.check}>
            <span>
              {p.name.replace(/^Wavelength - /, '')} · {p.cards}
            </span>
            <input type="checkbox" checked={chosen.has(p.id)} onChange={() => togglePack(p.id)} />
          </label>
        ))}
      </div>
      <div className={s.panelP}>
        <p className={s.label}>Rules</p>
        {stepper('target', 'Target score', 1, 5, 20)}
        {stepper('options', 'Spectrum options', 1, 2, 6)}
        {stepper('finalHold', 'Final board (seconds)', 1, 0, 20)}
        <TimerSetting label="Psychic thinking" value={st.thinkSeconds} min={15} max={180} step={15} fallback={60} latest={() => current('thinkSeconds')} onSet={(v) => set('thinkSeconds', v)} theme={theme} />
        <TimerSetting label="Dial" value={st.dialSeconds} min={20} max={240} step={10} fallback={90} latest={() => current('dialSeconds')} onSet={(v) => set('dialSeconds', v)} theme={theme} />
        <TimerSetting label="Warm-up" value={st.warmupSeconds} min={5} max={60} step={5} fallback={15} latest={() => current('warmupSeconds')} onSet={(v) => set('warmupSeconds', v)} theme={theme} />
        <TimerSetting label="Write your own" value={st.writeSeconds} min={20} max={180} step={10} fallback={60} latest={() => current('writeSeconds')} onSet={(v) => set('writeSeconds', v)} theme={theme} />
        <TimerSetting label="Mirror-round clue" value={st.mirrorClueSeconds} min={15} max={180} step={15} fallback={45} latest={() => current('mirrorClueSeconds')} onSet={(v) => set('mirrorClueSeconds', v)} theme={theme} />
        {(
          [
            ['bonus', 'Left / right bonus'],
            ['showExample', 'Show example'],
            ['allowEdits', 'Edit after submit'],
          ] as const
        ).map(([key, label]) => {
          const on = key === 'allowEdits' ? !!setup.allowEdits : !!st[key];
          return (
            <div key={key} className={s.settingRow}>
              <span>{label}</span>
              <button type="button" role="switch" aria-checked={on} aria-label={label} data-key={key} className={`${s.sw} ${on ? s.swOn : ''}`} onClick={flip} />
            </div>
          );
        })}
      </div>
      <div className={s.panelP}>
        <div className={s.phoneHead}>
          <p className={s.label}>Teams</p>
          <button type="button" className={s.btnYellow} style={{ minHeight: 44, fontSize: 15 }} onClick={() => set('teamShuffle', true)}>
            Shuffle
          </button>
        </div>
        <div className={s.teamsGrid}>
          {[0, 1].map((i) => (
            <div key={i} className={s.teamCol}>
              <input
                className={`${s.input} ${s.teamInput}`}
                style={{ ['--team-ring' as string]: WAVE.team[i as 0 | 1] } as React.CSSProperties}
                placeholder={`Team ${i + 1} name`}
                aria-label={`Team ${i + 1} name`}
                maxLength={24}
                dir="auto"
                value={names[i] ?? teams[i]?.name ?? ''}
                onChange={(e) => {
                  const n: [string | null, string | null] = [...names] as [string | null, string | null];
                  n[i] = e.target.value;
                  setNames(n);
                  set('teamName', { index: i, name: e.target.value });
                }}
              />
              {(teams[i]?.members ?? []).map((id) => {
                const p = map.get(id);
                return p ? (
                  <button key={id} type="button" className={s.chip} aria-label={`Move ${p.name} to the other team`} onClick={() => set('teamMove', { player: id })}>
                    <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={30} outline={2} />
                    {p.name}
                  </button>
                ) : null;
              })}
            </div>
          ))}
        </div>
        <p className={s.phoneSub} style={{ color: WAVE.ink }}>
          Name both teams · tap a player to move
        </p>
        {x.teamIssue && !x.tooFew ? <p className={s.notice}>{ISSUE[x.teamIssue] ?? 'Check the teams'}</p> : null}
      </div>
      <Dock>
        {canStartNow ? (
          <button type="button" className={s.btnCream} disabled={starting || blocked} onClick={() => startOnce(LOBBY_EVENTS.startNow)}>
            Start now
          </button>
        ) : null}
        <button type="button" className={s.btnRed} disabled={starting || blocked} onClick={() => startOnce(LOBBY_EVENTS.start)}>
          Start ▶
        </button>
      </Dock>
    </div>
  );
}
