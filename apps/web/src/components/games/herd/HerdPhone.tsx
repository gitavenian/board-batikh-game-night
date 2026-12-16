'use client';

import { GAME_EVENTS, LOBBY_EVENTS, type PublicPlayer } from '@board-batikh/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Countdown } from '@/components/game/Countdown';
import { PauseBanner, useOnce, type Emit } from '@/components/game/PhoneGame';
import { ScoreCheckButton } from '@/components/game/ScoreCheck';
import { TimerChip, canAddTime } from '@/components/game/Timer';
import { TimerSetting } from '@/components/game/TimerSetting';
import { ChoiceSetting, SCOREBOARD_CHOICES } from '@/components/game/ChoiceSetting';
import type { GameScreenView, PlayerEngine } from '@/components/game/types';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import { PinkCow, QuestionCard } from './HerdArt';
import type { HerdPlayerView, HerdSetupView } from './types';
import s from './herd.module.css';
import { goKey } from '@/components/game/goKey';

const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');

/**
 * Herd Mentality · phone (boards screens/herd/Herd-Phone-*). The server sends this phone ONLY its own
 * view: the reader's private options, this player's own answer/draft, the merge controls only to the
 * merge controller. Translate (English cards) flips the question on THIS phone only.
 */
export function HerdPhone({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const g = view.game?.game as HerdPlayerView | undefined;
  const engine = view.game?.engine;
  const finished = engine?.finished ?? null;
  if (!g || !engine) return null;
  const players = view.players;
  const me = view.you?.playerId ?? '';
  const phaseId = engine.phaseId;
  const paused = view.overlay.kind === 'paused';
  const send = (event: string, body: Record<string, unknown> = {}) => emit(event, { ...body, phaseId });

  let body: React.ReactNode;
  if (finished) body = <PhoneEnd g={g} players={players} me={me} score={view.you?.score ?? 0} finished={finished} stickerUrl={(view.game as { stickerUrl?: string | null }).stickerUrl ?? null} emit={emit} />;
  else if (g.stage === 'intro') body = <Intro g={g} players={players} canNext={engine.canNext} onBegin={() => send(GAME_EVENTS.next)} seq={view.seq} />;
  else if (g.stage === 'choosing') body = g.isReader ? <ReaderPick g={g} seq={view.seq} send={send} /> : <Waiting title={`${nameOf(players, g.reader)} is choosing a question…`} sub="Look at the screen" />;
  else if (g.stage === 'writing') body = g.isReader ? <ReaderWrite engine={engine} seq={view.seq} send={send} paused={paused} players={players} /> : <Waiting title={`${nameOf(players, g.reader)} is writing a question…`} sub="Get ready to answer" />;
  else if (g.stage === 'answering') body = <Answer g={g} engine={engine} seq={view.seq} send={send} paused={paused} timerCanAdd={canAddTime(view.timer)} players={players} />;
  else if (g.stage === 'merging') body = g.isController && g.merge ? <MergeControls g={g} players={players} seq={view.seq} send={send} /> : <Waiting title="Same answer?" sub={`The group decides out loud · ${nameOf(players, g.controller)} taps on their phone`} />;
  else if (g.stage === 'reveal') body = <Result g={g} score={view.you?.score ?? 0} canNext={engine.canNext} seq={view.seq} onNext={() => send(GAME_EVENTS.next)} onScoreCheck={(open) => send(GAME_EVENTS.gameAction, { action: { type: 'scoreCheck', open } })} />;
  else body = <Board g={g} players={players} score={view.you?.score ?? 0} canNext={engine.canNext} seq={view.seq} onNext={() => send(GAME_EVENTS.next)} />;

  return (
    <div className={s.phone}>
      <div className={s.phoneInner}>
        <PauseBanner view={view} receivedAt={receivedAt} onResume={() => emit(GAME_EVENTS.resume, {})} />
        {!finished && (g.stage === 'answering' || g.stage === 'writing') ? (
          <div className={s.phoneHead}>
            <span className={s.title} style={{ fontSize: 16 }}>
              {g.stage === 'writing' ? 'Write your question' : 'Think like the herd'}
            </span>
            <TimerChip timer={view.timer} receivedAt={receivedAt} />
          </div>
        ) : null}
        <div key={`${g.stage}:${g.round}`} className={`bb-phone-enter ${s.phoneBody}`}>
          {body}
        </div>
      </div>
      {view.overlay.kind === 'countdown' ? <Countdown endsAt={view.overlay.endsAt} serverNow={view.overlay.serverNow} receivedAt={receivedAt} size="phone" /> : null}
    </div>
  );
}

function Waiting({ title, sub }: { title: string; sub?: string }) {
  return (
    <div style={{ textAlign: 'center', paddingTop: 50 }}>
      <h2 className={`${s.title} ${s.phoneBig}`}>{title}</h2>
      {sub ? <p className={s.phoneSub} style={{ marginTop: 10 }}>{sub}</p> : null}
    </div>
  );
}

function Intro({ g, players, canNext, onBegin, seq }: { g: HerdPlayerView; players: PublicPlayer[]; canNext: boolean; onBegin: () => void; seq: number }) {
  const { busy, mark } = useOnce(seq);
  if (!g.isStarter) return <Waiting title="Get ready!" sub={`${nameOf(players, g.reader)} reads first · look at the screen`} />;
  return (
    <>
      <Waiting title="You’re the first reader" sub="Read the rules on the screen, then begin" />
      <Dock>
        <button
          type="button"
          className={s.btnMint}
          disabled={!canNext || busy}
          onClick={() => {
            mark();
            onBegin();
          }}
        >
          Begin ▶
        </button>
      </Dock>
    </>
  );
}

function TranslatedCard({ q, size = 'phone', wave = 'mint' }: { q: { text: string; dir: 'ltr' | 'rtl'; translationAr?: string | null; language?: string | null }; size?: 'phone' | 'small'; wave?: 'mint' | 'pink' }) {
  const [ar, setAr] = useState(false);
  const canTranslate = !!q.translationAr && q.language === 'en';
  return (
    <>
      <QuestionCard size={size} wave={wave} text={ar && canTranslate ? q.translationAr! : q.text} dir={ar && canTranslate ? 'rtl' : q.dir} />
      {canTranslate ? (
        <button type="button" className={s.translate} onClick={() => setAr(!ar)} aria-pressed={ar}>
          {ar ? 'English' : 'عربي'}
        </button>
      ) : null}
    </>
  );
}

function ReaderPick({ g, seq, send }: { g: HerdPlayerView; seq: number; send: (e: string, b?: Record<string, unknown>) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const { busy, mark } = useOnce(seq);
  if (g.exhausted || !g.options.length) return <Waiting title="Out of questions" sub="The host decides on the laptop (skip round or end game)" />;
  return (
    <>
      <div style={{ textAlign: 'center' }}>
        <h2 className={s.title} style={{ margin: 0, fontSize: 22 }}>
          You’re the reader
        </h2>
        <p className={s.phoneSub}>Pick this round’s question — no rush</p>
      </div>
      {g.options.map((o, i) => (
        <QuestionCard key={o.drawId} size="small" wave={i % 2 ? 'pink' : 'mint'} text={o.text} dir={o.dir} selected={picked === o.drawId} onClick={() => setPicked(o.drawId)} />
      ))}
      <button
        type="button"
        className={s.btn}
        disabled={busy}
        onClick={() => {
          mark();
          send(GAME_EVENTS.gameAction, { action: { type: 'write' } });
        }}
      >
        Write your own
      </button>
      <Dock>
        <button
          type="button"
          className={s.btnMint}
          disabled={!picked || busy}
          onClick={() => {
            mark();
            send(GAME_EVENTS.gameAction, { action: { type: 'pick', drawId: picked } });
          }}
        >
          Use this question ▶
        </button>
      </Dock>
    </>
  );
}

function ReaderWrite({ engine, seq, send, paused, players }: { engine: PlayerEngine; seq: number; send: (e: string, b?: Record<string, unknown>) => void; paused: boolean; players: PublicPlayer[] }) {
  const draft = (engine.yourDraft as { question?: string } | undefined)?.question ?? '';
  const [text, setText] = useState(draft);
  const [he, setHe] = useState('');
  const [she, setShe] = useState('');
  const heSheBtn = useRef<HTMLButtonElement>(null); // SYS-UI-03: Go in a he/she word field = the he/she button
  const { busy, mark } = useOnce(seq);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const area = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const update = (v: string) => {
    setText(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => send(GAME_EVENTS.draft, { payload: { question: v } }), 600);
  };
  const slots = [...text.matchAll(/\{player(\d*)/g)].map((m) => Number(m[1] || 1));
  const nextSlot = () => {
    let n = 1;
    while (slots.includes(n)) n++;
    return n;
  };
  const insert = (token: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? text.length;
    update(text.slice(0, at) + token + text.slice(el?.selectionEnd ?? at));
  };
  const lastSlot = slots.length ? Math.max(...slots) : 1;
  const tag = (n: number) => (n === 1 ? 'player' : `player${n}`);
  const preview = text.replace(/\{player(\d*):([^|}]*)\|([^}]*)\}/g, '$2/$3').replace(/\{player(\d*)\}/g, (_, n) => `[Player${n ? ` ${n}` : ''}]`);
  if (engine.submitted)
    return <Waiting title="Question sent ✓" sub="It shows on the screen when the round starts" />;
  return (
    <>
      <textarea ref={area} className={`${s.input} ${s.textarea}`} dir="auto" maxLength={160} placeholder="Name something…" value={text} onChange={(e) => update(e.target.value)} aria-label="Your question" />
      <div className={s.helpers}>
        <button type="button" className={`${s.chip} ${s.chipOn}`} disabled={slots.length >= players.length} onClick={() => insert(`{${tag(nextSlot())}}`)}>
          Add player
        </button>
        <input className={s.input} style={{ width: 90, minHeight: 36, fontSize: 14 }} placeholder="he-word" value={he} onChange={(e) => setHe(e.target.value.replace(/[{}|]/g, ''))} aria-label="he form" onKeyDown={(e) => goKey(e, heSheBtn)} />
        <input className={s.input} style={{ width: 90, minHeight: 36, fontSize: 14 }} placeholder="she-word" value={she} onChange={(e) => setShe(e.target.value.replace(/[{}|]/g, ''))} aria-label="she form" onKeyDown={(e) => goKey(e, heSheBtn)} />
        <button ref={heSheBtn} type="button" className={s.chip} disabled={!he.trim() || !she.trim() || !slots.length} onClick={() => insert(`{${tag(lastSlot)}:${he.trim()}|${she.trim()}}`)}>
          he/she
        </button>
      </div>
      <p className={s.phoneSub}>Players are picked at random when the question is shown. Preview: {preview || '—'}</p>
      <Dock>
        <button type="button" className={s.btn} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'backToOptions' } }))}>
          Back
        </button>
        <button type="button" className={s.btnMint} disabled={busy || paused || text.trim().length < 3} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { question: text.trim() } }))}>
          {paused ? 'After resume' : 'Use this question ▶'}
        </button>
      </Dock>
    </>
  );
}

function Answer({ g, engine, seq, send, paused, timerCanAdd, players }: { g: HerdPlayerView; engine: PlayerEngine; seq: number; send: (e: string, b?: Record<string, unknown>) => void; paused: boolean; timerCanAdd: boolean; players: PublicPlayer[] }) {
  const draft = typeof engine.yourDraft === 'string' ? engine.yourDraft : '';
  const [text, setText] = useState(draft);
  const { busy, mark } = useOnce(seq);
  const lockIn = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const update = (v: string) => {
    setText(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => send(GAME_EVENTS.draft, { payload: v }), 600);
  };
  const q = g.question;
  return (
    <>
      {g.hasCow ? (
        <div className={s.banner}>
          <PinkCow width={64} />
          <span style={{ fontWeight: 800, fontSize: 14 }}>
            <b>You have the pink cow.</b> You can’t win while it’s yours. It moves to the next player who’s the only one alone with an answer.
          </span>
        </div>
      ) : null}
      {q ? <TranslatedCard q={q} /> : null}
      {engine.submitted ? (
        <div className={s.result}>
          <div className={s.title} style={{ fontSize: 22 }}>
            Locked in ✓
          </div>
          <div className={s.mergeAnswer} style={{ fontSize: 24, marginTop: 6 }} dir="auto">
            {String(engine.yourSubmission ?? '')}
          </div>
          <p className={s.phoneSub} style={{ marginTop: 6 }}>
            Look at the screen · {players.length ? 'waiting for the others' : ''}
          </p>
          {engine.canEdit ? (
            <button type="button" className={s.btnGhost} style={{ marginTop: 8 }} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.edit))}>
              Edit
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <label className={s.phoneSub} htmlFor="herd-answer">
            YOUR ANSWER
          </label>
          <input id="herd-answer" className={s.input} dir="auto" maxLength={60} autoComplete="off" value={text} onChange={(e) => update(e.target.value)} onKeyDown={(e) => goKey(e, lockIn)} />
          {timerCanAdd ? (
            <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
              +30s · once per round
            </button>
          ) : null}
          <Dock>
            <button ref={lockIn} type="button" className={s.btnMint} disabled={busy || paused || !text.trim()} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: text.trim() }))}>
              {paused ? 'Lock in after resume' : 'Lock in ▶'}
            </button>
          </Dock>
        </>
      )}
    </>
  );
}

function MergeControls({ g, players, seq, send }: { g: HerdPlayerView; players: PublicPlayer[]; seq: number; send: (e: string, b?: Record<string, unknown>) => void }) {
  const [sel, setSel] = useState<string[]>([]);
  const { busy, mark } = useOnce(seq);
  const m = g.merge!;
  const merged = new Set(m.merged);
  const act = (action: Record<string, unknown>) => {
    mark();
    setSel([]);
    send(GAME_EVENTS.gameAction, { action: { ...action, rev: m.rev } });
  };
  return (
    <>
      <div style={{ textAlign: 'center' }}>
        <h2 className={s.title} style={{ margin: 0, fontSize: 22 }}>
          Same answer?
        </h2>
        <p className={s.phoneSub}>You tap · the group decides out loud. Select answers that mean the same, then Merge.</p>
      </div>
      {m.groups.map((grp) => {
        const on = sel.includes(grp.id);
        return (
          <div key={grp.id} style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
            <button type="button" className={`${s.mergeCard} ${on ? s.mergeCardOn : ''}`} style={{ flex: 1 }} aria-pressed={on} onClick={() => setSel(on ? sel.filter((x) => x !== grp.id) : [...sel, grp.id])}>
              <span style={{ flex: 1 }}>
                <span className={s.mergeAnswer} dir="auto">
                  {grp.answers.join(' = ')}
                </span>
                <span className={s.mergeWho} style={{ display: 'block' }}>
                  {grp.members.map((id) => nameOf(players, id)).join(', ')} · ×{grp.members.length}
                </span>
              </span>
            </button>
            {merged.has(grp.id) ? (
              <button type="button" className={s.btnGhost} disabled={busy} onClick={() => act({ type: 'split', group: grp.id })}>
                Undo
              </button>
            ) : null}
          </div>
        );
      })}
      <button type="button" className={s.btnPink} disabled={sel.length < 2 || busy} onClick={() => act({ type: 'merge', groups: sel })}>
        Merge selected ({sel.length})
      </button>
      <Dock>
        <button type="button" className={s.btnMint} disabled={busy} onClick={() => act({ type: 'done' })}>
          Done ▶ show results
        </button>
      </Dock>
    </>
  );
}

function Result({ g, score, canNext, seq, onNext, onScoreCheck }: { g: HerdPlayerView; score: number; canNext: boolean; seq: number; onNext: () => void; onScoreCheck: (open: boolean) => void }) {
  const r = g.myResult;
  const { busy, mark } = useOnce(seq);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 2500); // let the projector reveal play before the reader moves on
    return () => clearTimeout(t);
  }, []);
  const gain = r?.points ?? 0;
  return (
    <>
      <div className={s.result}>
        {!r?.answered ? (
          <>
            <div className={s.resultBig}>—</div>
            <b>No answer this round</b>
          </>
        ) : gain ? (
          <>
            <div className={s.resultBig}>+{gain}</div>
            <b>{r.herd ? 'You’re in the herd!' : 'Second herd!'}</b>
          </>
        ) : (
          <>
            <div className={s.resultBig}>0</div>
            <b>No point this time</b>
          </>
        )}
        {r?.answer ? (
          <div className={s.mergeAnswer} style={{ marginTop: 10 }} dir="auto">
            {r.answer} ×{r.groupSize}
          </div>
        ) : null}
        <p className={s.phoneSub} style={{ marginTop: 8 }}>
          {score + gain} {score + gain === 1 ? 'cow' : 'cows'} · first to {g.settings.target}
        </p>
      </div>
      {r?.cowToMe ? (
        <div className={s.banner}>
          <PinkCow width={64} />
          <b>The pink cow is yours now — you can’t win while you hold it.</b>
        </div>
      ) : r?.cowFromMe ? (
        <div className={s.banner}>
          <b>The pink cow left you — you can win again!</b>
        </div>
      ) : null}
      {g.isReader ? (
        <Dock>
          <ScoreCheckButton can={!!g.canScoreCheck} open={!!g.scoreCheckOpen} onToggle={onScoreCheck} className={s.btnGhost} disabled={busy} />
          <button type="button" className={s.btnMint} disabled={!canNext || busy || !ready} onClick={() => (mark(), onNext())}>
            Next round ▶
          </button>
        </Dock>
      ) : (
        <p className={s.phoneSub} style={{ textAlign: 'center' }}>
          Look at the screen
        </p>
      )}
    </>
  );
}

function Board({ g, players, score, canNext, seq, onNext }: { g: HerdPlayerView; players: PublicPlayer[]; score: number; canNext: boolean; seq: number; onNext: () => void }) {
  const { busy, mark } = useOnce(seq);
  return (
    <>
      <div className={s.result}>
        <div className={s.title} style={{ fontSize: 20 }}>
          Your cows
        </div>
        <div className={s.resultBig}>{score}</div>
        <p className={s.phoneSub}>
          first to {g.settings.target}
          {g.hasCow ? ' · you have the pink cow' : ''}
        </p>
      </div>
      {g.isReader ? (
        <Dock>
          <button type="button" className={s.btnMint} disabled={!canNext || busy} onClick={() => (mark(), onNext())}>
            Continue ▶
          </button>
        </Dock>
      ) : (
        <p className={s.phoneSub} style={{ textAlign: 'center' }}>
          Standings · the next round starts by itself (or when {nameOf(players, g.reader)} taps Continue)
        </p>
      )}
    </>
  );
}

function PhoneEnd({ g, players, me, score, finished, stickerUrl, emit }: { g: HerdPlayerView; players: PublicPlayer[]; me: string; score: number; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null; emit: Emit }) {
  const won = finished.winners.includes(me) && !finished.cancelled;
  const p = players.find((x) => x.id === me);
  const sticker = photoSrc(stickerUrl);
  return (
    <>
      {p ? (
        <span className={s.endAvatar}>
          <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={116} outline={5} />
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
          {won && sticker ? <img className={s.endSticker} src={sticker} alt="Herd Mentality sticker" /> : null}
        </span>
      ) : null}
      {won ? <p className={s.endWon}>You won</p> : null}
      <h1 className={s.title} style={{ margin: 0, textAlign: 'center', fontSize: 30 }}>
        {finished.cancelled ? 'Game cancelled' : won ? 'Herd Mentality' : 'Game over'}
      </h1>
      <p className={s.endSub}>
        {score} {score === 1 ? 'cow' : 'cows'}
        {g.hasCow ? ' · ended with the pink cow' : ''}
        {won ? ' · the sticker is yours' : ''}
      </p>
      {!won && !finished.cancelled && finished.winners.length ? <p className={s.endSub}>{finished.winners.map((id) => nameOf(players, id)).join(' & ')} won</p> : null}
      <div className={s.title} style={{ fontSize: 16 }}>
        Your herd moments
      </div>
      {g.moments.length ? (
        <div className={s.endMoments}>
          {g.moments.map((m, i) => (
            <div key={m.id ?? `${m.round}-${i}`} className={s.endMoment}>
              <span dir={m.dir ?? 'auto'}>{m.question}</span>
              <span className={s.wonA}>
                <b dir="auto">{m.answer}</b> with {m.others} {m.others === 1 ? 'other' : 'others'}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className={s.endEmpty}>No herd moments this time</p>
      )}
      <Dock>
        <button type="button" className={s.btnMint} onClick={() => emit(GAME_EVENTS.backToMenu, {})}>
          Back to menu
        </button>
      </Dock>
    </>
  );
}

export function HerdSetupPhone({ setup, isOwner, ownerName, canStartNow, emit, players = [] }: { setup: HerdSetupView; isOwner: boolean; ownerName: string; canStartNow: boolean; emit: Emit; players?: PublicPlayer[] }) {
  const st = setup.settings as Record<string, unknown>;
  const [starting, setStarting] = useState(false);
  // last value this phone sent per setting: rapid taps step from it, not from a view that has not caught up yet
  const sent = useRef<Record<string, { v: unknown } | undefined>>({});
  const startOnce = (event: string) => {
    setStarting(true);
    emit(event, {});
    setTimeout(() => setStarting(false), 1500); // a refused start (e.g. not enough content) can be retried
  };
  if (!isOwner)
    return (
      <div className={s.phone}>
          <div className={s.phoneInner}>
          <Waiting title="Herd Mentality" sub={`${ownerName} is setting up · look at the screen`} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
            {players.map((p) => (
              <Avatar key={p.id} name={p.name} color={p.color} photoUrl={p.photoUrl} size={50} outline={3} muted={!p.connected} />
            ))}
          </div>
        </div>
      </div>
    );
  const set = (key: string, value: unknown) => {
    const mine = { v: value };
    sent.current[key] = mine;
    setTimeout(() => {
      if (sent.current[key] === mine) sent.current[key] = undefined; // a refused change must not stick
    }, 2000);
    emit(LOBBY_EVENTS.changeSetting, { key, value });
  };
  const chosen = new Set((setup.packs ?? []).map((p) => p.pack));
  const togglePack = (id: string) => {
    // build on the last tap still on its way to the server (two quick taps must not undo each other)
    const pending = sent.current.packs?.v as { pack: string }[] | undefined;
    const base = pending ? new Set(pending.map((p) => p.pack)) : chosen;
    const next = base.has(id) ? [...base].filter((x) => x !== id) : [...base, id];
    set('packs', next.map((pack) => ({ pack })));
  };
  const step = (key: string, delta: number, min: number, max: number, noLimit = false) => {
    const p = sent.current[key];
    const v = p && p.v !== st[key] ? p.v : st[key];
    if (v === 'noLimit') return set(key, delta < 0 ? max : 'noLimit');
    const n = Number(v) + delta;
    if (n > max) return noLimit ? set(key, 'noLimit') : undefined;
    if (n < min) return;
    set(key, n);
  };
  const stepper = (key: string, label: string, delta: number, min: number, max: number, unit = '', noLimit = false) => (
    <div className={s.toggleRow}>
      <span>{label}</span>
      <span className={s.stepper}>
        <button type="button" className={s.stepBtn} aria-label={`Less ${label}`} onClick={() => step(key, -delta, min, max, noLimit)}>
          −
        </button>
        <b style={{ minWidth: 70, textAlign: 'center' }}>{st[key] === 'noLimit' ? 'No limit' : `${st[key]}${unit}`}</b>
        <button type="button" className={s.stepBtn} aria-label={`More ${label}`} onClick={() => step(key, delta, min, max, noLimit)}>
          +
        </button>
      </span>
    </div>
  );
  const current = (key: string) => {
    const p = sent.current[key];
    return p && p.v !== st[key] ? p.v : st[key];
  };
  // shared timer setting (owner 2026-12-10): − value + and a separate "No limit" button
  const timerSetting = (key: string, label: string, delta: number, min: number, max: number, fallback: number) => (
    <TimerSetting label={label} value={st[key]} min={min} max={max} step={delta} fallback={fallback} latest={() => current(key)} onSet={(v) => set(key, v)} theme={{ row: s.toggleRow, stepBtn: s.stepBtn, noLimit: s.noLimitBtn, noLimitOn: s.noLimitOn }} />
  );
  const sw = (key: string, label: string, on: boolean, onChange?: (v: boolean) => void) => (
    <div className={s.toggleRow}>
      <span>{label}</span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className={`${s.sw} ${on ? s.swOn : ''}`} onClick={() => (onChange ? onChange(!on) : set(key, !on))} />
    </div>
  );
  const LANG: Record<string, string> = { en: 'English', ar: 'Arabic', hy: 'Armenian' };
  return (
    <div className={s.phone}>
      <div className={s.phoneInner}>
        <h2 className={s.title} style={{ margin: 0, textAlign: 'center', fontSize: 24 }}>
          Herd Mentality
        </h2>
        <div className={s.result} style={{ textAlign: 'left' }}>
          <b>Question packs</b>
          {setup.packOptions.map((p) => (
            <label key={p.id} className={s.toggleRow} style={{ cursor: 'pointer' }}>
              <span>
                {p.name.replace(/^Herd - /, '')} <span className={s.phoneSub}>· {LANG[p.language ?? ''] ?? ''} · {p.cards}</span>
              </span>
              <input type="checkbox" checked={chosen.has(p.id)} onChange={() => togglePack(p.id)} style={{ width: 22, height: 22 }} />
            </label>
          ))}
          <div className={s.toggleRow}>
            <span>Scoring</span>
            <span className={s.seg}>
              {(['classic', 'ranked'] as const).map((m) => (
                <button key={m} type="button" className={st.scoring === m ? s.segOn : ''} aria-pressed={st.scoring === m} onClick={() => set('scoring', m)}>
                  {m === 'classic' ? 'Classic' : 'Ranked'}
                </button>
              ))}
            </span>
          </div>
          {stepper('target', 'Points to win', 1, 3, 20)}
          {timerSetting('answerSeconds', 'Answer timer', 5, 10, 120, 30)}
          {timerSetting('writeSeconds', 'Write timer', 10, 20, 180, 60)}
          {stepper('options', 'Question options', 1, 2, 6)}
          {sw('pinkCow', 'Pink cow', !!st.pinkCow)}
          {sw('showExample', 'Show example', !!st.showExample)}
          {sw('allowEdits', 'Edit after submit', !!setup.allowEdits)}
          <ChoiceSetting label="Scoreboard" value={st.scoreboardEvery} options={SCOREBOARD_CHOICES} onSet={(v) => set('scoreboardEvery', v)} hint="Standings appear by themselves at these points · Score Check is always available on a result" />
        </div>
        <button type="button" className={s.btnGhost} onClick={() => emit(LOBBY_EVENTS.backFromSetup, {})}>
          ← Back to the menu
        </button>
        <Dock>
          {canStartNow ? (
            <button type="button" className={s.btn} disabled={starting || !!(setup as { tooFew?: boolean }).tooFew} onClick={() => startOnce(LOBBY_EVENTS.startNow)}>
              Start now
            </button>
          ) : null}
          <button type="button" className={s.btnMint} disabled={!chosen.size || starting || !!(setup as { tooFew?: boolean }).tooFew} onClick={() => startOnce(LOBBY_EVENTS.start)}>
            Start ▶
          </button>
        </Dock>
      </div>
    </div>
  );
}

/** Bottom action dock. Portalled to <body>: the screen-enter animation transforms its wrapper, which would
 *  otherwise become the containing block of a position:fixed dock and pin it mid-screen over the content. */
function Dock({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={s.dock} data-game="herd">{children}</div>, document.body);
}
