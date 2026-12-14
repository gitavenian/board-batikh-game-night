'use client';

import { GAME_EVENTS, LOBBY_EVENTS, TONES, type PublicPlayer, type TimerView } from '@board-batikh/shared';
import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Countdown } from '@/components/game/Countdown';
import { PauseBanner, useOnce, type Emit } from '@/components/game/PhoneGame';
import { TimerChip, canAddTime } from '@/components/game/Timer';
import { TimerSetting } from '@/components/game/TimerSetting';
import type { GameScreenView, PlayerEngine } from '@/components/game/types';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { QuipMark } from './QuipArt';
import type { QuipPlayerView, WinningLine } from './types';
import s from './quiplash.module.css';

type Send = (event: string, body?: Record<string, unknown>) => void;
type Entry = { text?: string; safety?: boolean };
const MAX = 80;
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');
const fmt = (n: number) => n.toLocaleString('en-US');

function Dock({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={s.dock} data-game="quiplash">{children}</div>, document.body);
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

function useDraft(send: Send) {
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  return (payload: unknown) => {
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => send(GAME_EVENTS.draft, { payload }), 500);
  };
}

function EditDock({ engine, seq, send }: { engine: PlayerEngine; seq: number; send: Send }) {
  const { busy, mark } = useOnce(seq);
  if (!engine.canEdit) return null;
  return (
    <Dock>
      <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.edit))}>
        Edit
      </button>
    </Dock>
  );
}

/**
 * Quiplash · phone (boards screens/quip/Quip-Phone-*). This phone receives ONLY its own view: its own prompts and
 * Safety Quips while writing, the two anonymous answers while voting (an author sees only their own answer and
 * can't vote), the final answers without its own, and its own winning lines at the end. Every action is
 * re-validated on the server.
 */
export function QuiplashPhone({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const g = view.game?.game as QuipPlayerView | undefined;
  const engine = view.game?.engine;
  if (!g || !engine) return null;
  const finished = engine.finished ?? null;
  const players = view.players;
  const me = view.you?.playerId ?? '';
  const send: Send = (event, body = {}) => emit(event, { ...body, phaseId: engine.phaseId });
  const paused = view.overlay.kind === 'paused';
  const stickerUrl = (view.game as { stickerUrl?: string | null } | undefined)?.stickerUrl ?? null;
  const canAdd = canAddTime(view.timer);
  const score = view.you?.score ?? 0;
  const seq = view.seq;

  let body: ReactNode = null;
  if (finished) body = <PhoneEnd g={g} players={players} me={me} score={score} finished={finished} stickerUrl={stickerUrl} emit={emit} seq={seq} />;
  else if (g.stage === 'intro') body = <Intro g={g} engine={engine} seq={seq} send={send} />;
  else if (g.stage === 'writing' || g.stage === 'finalWrite' || g.stage === 'tbWrite') {
    if (g.exhausted) body = <Waiting title="Finding prompts…" sub="The host decides on the laptop." />;
    else if (g.stage === 'tbWrite' && !g.tiebreak?.tied) body = <Waiting title="Tiebreaker!" sub={`${g.tied.map((id) => nameOf(players, id)).join(' & ')} are writing one more answer. You’ll vote next.`} />;
    else if (engine.submitted)
      body = (
        <>
          <Waiting title="Answers in ✓" sub="Waiting for the others… watch the big screen." />
          <EditDock engine={engine} seq={seq} send={send} />
        </>
      );
    else body = <Write key={`${g.stage}:${g.round}:${g.prompts.map((p) => p.id).join(',')}`} g={g} engine={engine} seq={seq} send={send} paused={paused} canAdd={canAdd} single={g.stage !== 'writing'} timer={view.timer} receivedAt={receivedAt} />;
  } else if (g.stage === 'vote' && g.matchup) {
    const m = g.matchup;
    body = m.mine ? (
      <>
        <Waiting title="You’re up!" sub="This is your matchup — you can’t vote on it. Fingers crossed." />
        <p className={s.phonePrompt} dir={m.prompt.dir}>
          {m.prompt.text}
        </p>
        {m.answers.map((a) => (
          <p key={a.id} className={s.mine} dir={a.dir}>
            Your answer: “{a.text}”
          </p>
        ))}
      </>
    ) : engine.submitted ? (
      <>
        <Waiting title="Vote in ✓" sub="Watch the big screen for the result." />
        <EditDock engine={engine} seq={seq} send={send} />
      </>
    ) : (
      <Vote g={g} seq={seq} send={send} paused={paused} />
    );
  } else if (g.stage === 'reveal' && g.matchup) {
    const m = g.matchup;
    body = m.mine ? (
      <div className={s.result}>
        {m.myQuiplash ? <span className={s.resultBig}>QUIPLASH!</span> : null}
        <span className={s.resultBig} style={{ color: '#fff' }}>
          +{fmt(m.myPoints ?? 0)}
        </span>
        <p className={s.endSub}>{m.myQuiplash ? 'You got every vote!' : (m.myPoints ?? 0) > 0 ? 'Points for your answer' : 'No votes this time'}</p>
      </div>
    ) : (
      <Waiting title="The results are in" sub="Look at the big screen!" />
    );
  } else if (g.stage === 'scoreboard') {
    body = (
      <div className={s.waitBox}>
        <p className={s.label}>Your score</p>
        <b className={s.bigScore}>{fmt(score)}</b>
        <p>{g.round >= g.rounds ? 'Next: the final round — everyone answers the same prompt' : `Next: round ${g.round + 1} · points ×${g.round + 1}`}</p>
      </div>
    );
  } else if (g.stage === 'finalVote' && g.final) {
    body = engine.submitted ? (
      <>
        <Waiting title="Votes locked ✓" sub="Waiting for everyone else…" />
        <EditDock engine={engine} seq={seq} send={send} />
      </>
    ) : (
      <FinalVote g={g} engine={engine} seq={seq} send={send} paused={paused} />
    );
  } else if (g.stage === 'finalReveal') {
    body = (
      <div className={s.result}>
        <p className={s.label}>Final round</p>
        <span className={s.resultBig} style={{ color: '#fff' }}>
          +{fmt(g.final?.myPoints ?? 0)}
        </span>
        <p className={s.endSub}>Look at the big screen for the results.</p>
      </div>
    );
  } else if (g.stage === 'tbVote' && g.tiebreak) {
    const tb = g.tiebreak;
    body =
      tb.votesToGive <= 0 ? (
        <Waiting title="Tiebreaker!" sub={tb.tied ? 'Everyone else is voting on your answers. Good luck!' : 'Waiting for the votes…'} />
      ) : engine.submitted ? (
        <>
          <Waiting title="Vote in ✓" sub="Watch the big screen." />
          <EditDock engine={engine} seq={seq} send={send} />
        </>
      ) : (
        <TbVote g={g} seq={seq} send={send} paused={paused} />
      );
  } else if (g.stage === 'tbReveal') {
    const w = g.tiebreak?.winners ?? [];
    body = <Waiting title={w.includes(me) ? 'You won the tiebreaker!' : 'Tiebreaker results'} sub="Look at the big screen." />;
  }

  const timed = ['writing', 'vote', 'finalWrite', 'finalVote', 'tbWrite', 'tbVote'].includes(g.stage);
  // writing screens carry the timer in their own compact header row (QL-UI-01)
  const writingOwnHead = ['writing', 'finalWrite', 'tbWrite'].includes(g.stage) && !engine.submitted && !g.exhausted && g.prompts.length > 0;
  const showTimer = !finished && timed && view.timer.kind !== 'none' && !writingOwnHead;
  return (
    <div className={s.phone}>
      <PauseBanner view={view} receivedAt={receivedAt} onResume={() => emit(GAME_EVENTS.resume, {})} />
      {showTimer ? (
        <div className={s.phoneHead}>
          <span className={s.label}>{/vote/i.test(g.stage) ? 'Voting' : g.stage === 'finalWrite' ? 'Final round' : g.stage === 'tbWrite' ? 'Tiebreaker' : `Round ${g.round}`}</span>
          <TimerChip timer={view.timer} receivedAt={receivedAt} />
        </div>
      ) : null}
      <div key={`${g.stage}:${g.round}:${g.matchup?.prompt.text.length ?? ''}`} className={`bb-phone-enter ${s.phoneBody}`}>
        {body}
      </div>
      {view.overlay.kind === 'countdown' ? <Countdown endsAt={view.overlay.endsAt} serverNow={view.overlay.serverNow} receivedAt={receivedAt} size="phone" /> : null}
    </div>
  );
}

function Intro({ g, engine, seq, send }: { g: QuipPlayerView; engine: PlayerEngine; seq: number; send: Send }) {
  const { busy, mark } = useOnce(seq);
  return (
    <>
      <h1 className={s.phoneTitle} style={{ textAlign: 'center', fontSize: 42 }}>
        QUIPLASH
      </h1>
      <Waiting title="Get ready" sub={`Answer ${g.settings.perPlayer} prompt${g.settings.perPlayer === 1 ? '' : 's'}, then vote for the funniest answers. Any phone can begin.`} />
      {engine.canNext ? (
        <Dock>
          <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.next))}>
            Begin ▶
          </button>
        </Dock>
      ) : null}
    </>
  );
}

/** Writing: one prompt at a time (Prompt 1 of 2 …), Safety Quip, private Arabic, +30s, then one Submit for all. */
/**
 * Writing (QL-UI-01: compact for a 375×667 phone — one header row with the timer, the prompt, the answer box and one
 * tool row): one prompt at a time (Prompt 1 of 2 …), Safety Quip (reserved on the server, never another author's),
 * private Arabic, +30s only for a finite timer (QL-UI-02), then one Submit for all prompts.
 */
function Write({ g, engine, seq, send, paused, canAdd, single, timer, receivedAt }: { g: QuipPlayerView; engine: PlayerEngine; seq: number; send: Send; paused: boolean; canAdd: boolean; single: boolean; timer: TimerView; receivedAt: number }) {
  const prompts = g.prompts;
  const initial = (() => {
    const d = (engine.yourDraft ?? engine.yourSubmission) as { answers?: Record<string, Entry>; text?: string; safety?: boolean } | undefined;
    if (!d) return {} as Record<string, Entry>;
    if (single) return prompts[0] ? { [prompts[0].id]: { text: d.safety ? (prompts[0].quip ?? '') : (d.text ?? ''), safety: !!d.safety && !!prompts[0].quip } } : {};
    return Object.fromEntries(Object.entries(d.answers ?? {}).map(([k, v]) => [k, { text: v.safety ? (prompts.find((p) => p.id === k)?.quip ?? '') : (v.text ?? ''), safety: !!v.safety }]));
  })();
  const [answers, setAnswers] = useState<Record<string, Entry>>(initial);
  const [i, setI] = useState(0);
  const [ar, setAr] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const { busy, mark } = useOnce(seq);
  const save = useDraft(send);
  const p = prompts[Math.min(i, prompts.length - 1)];
  const payloadOf = (all: Record<string, Entry>, id: string | undefined = p?.id) => {
    const ok = (e: Entry | undefined) => !!e && (e.safety || !!e.text?.trim());
    const pack = (e: Entry) => (e.safety ? { safety: true } : { text: e.text!.trim() });
    if (single) {
      const e = id ? all[id] : undefined;
      return ok(e) ? pack(e!) : null;
    }
    return { answers: Object.fromEntries(Object.entries(all).filter(([, e]) => ok(e)).map(([k, e]) => [k, pack(e)])) };
  };
  const update = (id: string, e: Entry) => {
    const next = { ...answers, [id]: e };
    setAnswers(next);
    const pl = payloadOf(next, id);
    if (pl) save(pl);
  };
  // a requested Safety Quip arrives with the next view → fill it in (state adjusted while rendering; the server
  // already holds the reservation, so a timeout uses it even without a draft)
  if (asked && p && asked === p.id && p.quip) {
    setAsked(null);
    setAnswers({ ...answers, [p.id]: { text: p.quip, safety: true } });
  }
  if (!p) return <Waiting title="Waiting…" />;
  const cur = answers[p.id] ?? {};
  const done = (id: string) => !!answers[id] && (!!answers[id]!.safety || !!answers[id]!.text?.trim());
  const allDone = prompts.every((x) => done(x.id));
  const last = i >= prompts.length - 1;
  const showAr = ar && !!p.textAr;
  const onSafety = () => {
    if (p.quip) update(p.id, { text: p.quip, safety: true });
    else if (p.quipsLeft) {
      setAsked(p.id);
      send(GAME_EVENTS.gameAction, { action: { type: 'safetyQuip' } });
    }
  };
  const noQuip = !p.quip && !p.quipsLeft;
  return (
    <>
      <div className={s.writeHead}>
        <span className={s.label}>{single ? (g.stage === 'tbWrite' ? 'Tiebreaker' : 'Final round · same prompt') : `Round ${g.round} · prompt ${i + 1} of ${prompts.length}`}</span>
        <TimerChip timer={timer} receivedAt={receivedAt} />
      </div>
      <p className={s.phonePrompt} dir={showAr ? 'rtl' : p.dir}>
        {showAr ? p.textAr : p.text}
      </p>
      <div className={s.writeRow}>
        <label className={s.label} htmlFor="quip-answer">
          Your answer
        </label>
        {p.textAr ? (
          <button type="button" className={s.translate} onClick={() => setAr((v) => !v)} aria-pressed={ar}>
            {ar ? 'Show English' : 'عربي'}
          </button>
        ) : null}
      </div>
      <textarea id="quip-answer" className={s.input} dir="auto" maxLength={MAX} value={cur.text ?? ''} placeholder="Something funny…" onChange={(e) => update(p.id, { text: e.target.value, safety: false })} />
      <span className={s.counter}>
        {cur.safety ? 'Safety Quip · ' : ''}
        {(cur.text ?? '').length} / {MAX}
      </span>
      {ar && cur.safety && p.quipAr ? (
        <p className={s.quipAr} dir="rtl">
          {p.quipAr}
        </p>
      ) : null}
      <div className={`${s.tools} ${canAdd ? '' : s.toolsOne}`}>
        <button type="button" className={`${s.tool} ${cur.safety ? s.toolOn : ''}`} disabled={noQuip || asked === p.id} onClick={onSafety}>
          {noQuip ? 'No Safety Quip left' : asked === p.id ? 'Getting a Safety Quip…' : 'Safety Quip'}
        </button>
        {canAdd ? (
          <button type="button" className={s.tool} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
            +30s
          </button>
        ) : null}
      </div>
      <Dock>
        {!single && i > 0 ? (
          <button type="button" className={s.btnGhost} onClick={() => setI(i - 1)}>
            ◀ Back
          </button>
        ) : null}
        {!single && !last ? (
          <button type="button" className={s.btnPrimary} disabled={!done(p.id)} onClick={() => setI(i + 1)}>
            Next prompt ▶
          </button>
        ) : (
          <button type="button" className={s.btnPrimary} disabled={busy || paused || !allDone} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: payloadOf(answers) }))}>
            {paused ? 'Send after resume' : 'Submit ▶'}
          </button>
        )}
      </Dock>
    </>
  );
}

function Vote({ g, seq, send, paused }: { g: QuipPlayerView; seq: number; send: Send; paused: boolean }) {
  const m = g.matchup!;
  const { busy, mark } = useOnce(seq);
  return (
    <>
      <p className={s.label}>Which is funnier?</p>
      <p className={s.phonePrompt} dir={m.prompt.dir}>
        {m.prompt.text}
      </p>
      {m.answers.map((a, i) => (
        <button key={a.id} type="button" className={`${s.voteBtn} ${i ? s.voteBtnB : ''}`} dir={a.dir} disabled={busy || paused} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { answer: a.id } }))}>
          “{a.text}”
        </button>
      ))}
      <p className={s.note}>{paused ? 'Paused — vote after resume.' : 'Answers are anonymous. Tap one to vote.'}</p>
    </>
  );
}

/** Final round: stack the votes (tap an answer to add one, tap a coin to take it back); never your own answer. */
function FinalVote({ g, engine, seq, send, paused }: { g: QuipPlayerView; engine: PlayerEngine; seq: number; send: Send; paused: boolean }) {
  const total = g.settings.finalVotes;
  const draft = (engine.yourDraft as { votes?: Record<string, number> } | undefined)?.votes ?? {};
  const [votes, setVotes] = useState<Record<string, number>>(draft);
  const { busy, mark } = useOnce(seq);
  const save = useDraft(send);
  const used = Object.values(votes).reduce((a, b) => a + b, 0);
  const left = total - used;
  const change = (id: string, d: number) => {
    const n = Math.max(0, (votes[id] ?? 0) + d);
    if (d > 0 && left <= 0) return;
    const next = { ...votes, [id]: n };
    setVotes(next);
    save({ votes: next });
  };
  return (
    <>
      <p className={s.label}>
        {total} vote{total === 1 ? '' : 's'} · stack them
      </p>
      <p className={s.phonePrompt} dir={g.final!.prompt.dir}>
        {g.final!.prompt.text}
      </p>
      <div className={s.coinRow}>
        Votes left:
        {Array.from({ length: total }, (_, i) => (
          <i key={i} className={`${s.coin} ${i < left ? '' : s.coinEmpty}`} />
        ))}
        {left} left
      </div>
      {g.final!.answers.map((a) => {
        const n = votes[a.id] ?? 0;
        return (
          <div key={a.id} className={`${s.stackRow} ${n ? s.stackOn : ''}`} role="button" tabIndex={0} aria-label={`Add a vote: ${a.text}`} onClick={() => change(a.id, 1)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && change(a.id, 1)}>
            <span className={s.stackText} dir={a.dir}>
              {a.text}
            </span>
            {Array.from({ length: n }, (_, i) => (
              <button
                key={i}
                type="button"
                className={s.coinBtn}
                aria-label="Remove a vote"
                onClick={(e) => {
                  e.stopPropagation();
                  change(a.id, -1);
                }}
              >
                <i className={s.coin} style={{ display: 'block' }} />
              </button>
            ))}
          </div>
        );
      })}
      <p className={s.note}>Your own answer isn’t listed. Tap a coin to take a vote back.</p>
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={busy || paused || left !== 0} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { votes: Object.fromEntries(Object.entries(votes).filter(([, v]) => v > 0)) } }))}>
          {paused ? 'Send after resume' : left ? `Use ${left} more vote${left === 1 ? '' : 's'}` : 'Lock in votes ▶'}
        </button>
      </Dock>
    </>
  );
}

function TbVote({ g, seq, send, paused }: { g: QuipPlayerView; seq: number; send: Send; paused: boolean }) {
  const tb = g.tiebreak!;
  const k = tb.votesToGive;
  const [picked, setPicked] = useState<string[]>([]);
  const { busy, mark } = useOnce(seq);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= k ? (k === 1 ? [id] : p) : [...p, id]));
  return (
    <>
      <p className={s.label}>Tiebreaker · pick {k === 1 ? 'one answer' : `${k} different answers`}</p>
      <p className={s.phonePrompt} dir={tb.prompt.dir}>
        {tb.prompt.text}
      </p>
      {tb.answers.map((a) => (
        <button key={a.id} type="button" className={`${s.voteBtn} ${picked.includes(a.id) ? s.voteOn : ''}`} style={{ minHeight: 70 }} dir={a.dir} aria-pressed={picked.includes(a.id)} onClick={() => toggle(a.id)}>
          {a.text}
        </button>
      ))}
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={busy || paused || picked.length !== k} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { answers: picked } }))}>
          {paused ? 'Send after resume' : 'Lock in ▶'}
        </button>
      </Dock>
    </>
  );
}

function WinCard({ w }: { w: WinningLine }) {
  return (
    <div className={s.winCard}>
      <p dir={w.promptDir}>{w.prompt}</p>
      <q dir={w.dir}>{w.text}</q>
      <span className={s.winMeta}>
        {w.kind === 'final' ? `Final round · ${w.votes ?? 0} vote${w.votes === 1 ? '' : 's'}` : `${w.quiplash ? 'QUIPLASH! · ' : ''}${w.votes ?? 0} / ${w.of ?? 0} votes`} · +{fmt(w.points)}
      </span>
    </div>
  );
}

function PhoneEnd({ g, players, me, score, finished, stickerUrl, emit, seq }: { g: QuipPlayerView; players: PublicPlayer[]; me: string; score: number; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null; emit: Emit; seq: number }) {
  const { busy, mark } = useOnce(seq);
  const won = finished.winners.includes(me) && !finished.cancelled;
  const mine = players.find((p) => p.id === me);
  const sticker = photoSrc(stickerUrl);
  const ql = g.myQuiplashes;
  return (
    <>
      <div className={s.endHead}>
        <span className={s.endAvatar}>
          {mine ? <Avatar name={mine.name} color={mine.color} photoUrl={mine.photoUrl} size={110} outline={5} /> : null}
          {won && sticker ? (
            // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image
            <img className={s.mySticker} src={sticker} alt="Quiplash sticker" />
          ) : won ? (
            <span className={s.endMark}>
              <QuipMark />
            </span>
          ) : null}
        </span>
        {won ? <p className={s.label}>You won</p> : null}
        <h1 className={s.phoneTitle} style={{ fontSize: won ? 36 : 26 }}>
          {finished.cancelled ? 'Game cancelled' : won ? 'QUIPLASH' : `${finished.winners.map((id) => nameOf(players, id)).join(' & ') || 'Nobody'} won`}
        </h1>
        <p className={s.endSub}>
          {fmt(score)} points · {ql} QUIPLASH{ql === 1 ? '' : 'ES'}
          {won ? ' · the sticker is yours' : ''}
        </p>
      </div>
      <p className={s.label}>Your winning answers{g.myWins.length ? ` (${g.myWins.length})` : ''}</p>
      {g.myWins.length ? g.myWins.map((w, i) => <WinCard key={i} w={w} />) : <Waiting title="No winning answers this time 🎄" />}
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), emit(GAME_EVENTS.backToMenu, {}))}>
          Back to menu
        </button>
      </Dock>
    </>
  );
}

/** Phone · Quiplash setup: packs (+ Arabic tone filter), rules, timers, switches. Others wait. */
export function QuiplashSetupPhone({ setup, isOwner, ownerName, canStartNow, players, emit }: { setup: HerdSetupView; isOwner: boolean; ownerName: string; canStartNow: boolean; players: PublicPlayer[]; emit: Emit }) {
  const st = setup.settings as Record<string, unknown>;
  const [starting, setStarting] = useState(false);
  const sent = useRef<Record<string, { v: unknown } | undefined>>({});
  if (!isOwner) {
    return (
      <div className={s.phone}>
        <Waiting title={`${ownerName} is setting up Quiplash…`} sub="Look at the big screen. Your phone switches when the game starts.">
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
  const chosen = new Map((setup.packs ?? []).map((p) => [p.pack, p as { pack: string; tones?: string[] }]));
  const baseSel = () => {
    const pending = sent.current.packs?.v as { pack: string; tones?: string[] }[] | undefined;
    return pending ? new Map(pending.map((p) => [p.pack, p])) : new Map(chosen);
  };
  const sendPacks = (next: Map<string, { pack: string; tones?: string[] }>) => set('packs', [...next.values()].map((p) => (p.tones && p.tones.length < TONES.length ? { pack: p.pack, tones: p.tones } : { pack: p.pack })));
  const togglePack = (id: string) => {
    const next = baseSel();
    if (next.has(id)) next.delete(id);
    else next.set(id, { pack: id });
    sendPacks(next);
  };
  const toggleTone = (id: string, tone: string) => {
    const next = baseSel();
    const cur = next.get(id)?.tones ?? [...TONES];
    const tones = cur.includes(tone) ? cur.filter((t) => t !== tone) : [...cur, tone];
    if (!tones.length) return;
    next.set(id, { pack: id, tones });
    sendPacks(next);
  };
  const step = (key: string, delta: number, min: number, max: number) => {
    const n = Number(current(key)) + delta;
    if (n < min || n > max) return;
    set(key, n);
  };
  const stepper = (key: string, label: string, min: number, max: number, unit = '') => (
    <div className={s.settingRow}>
      <span>{label}</span>
      <span className={s.stepper}>
        <button type="button" className={s.stepBtn} aria-label={`Less ${label}`} onClick={() => step(key, -1, min, max)}>
          −
        </button>
        <b style={{ minWidth: 48, textAlign: 'center' }}>
          {String(st[key])}
          {unit}
        </b>
        <button type="button" className={s.stepBtn} aria-label={`More ${label}`} onClick={() => step(key, 1, min, max)}>
          +
        </button>
      </span>
    </div>
  );
  const sw = (key: string, label: string, on: boolean) => (
    <div className={s.settingRow}>
      <span>{label}</span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} data-key={key} className={`${s.sw} ${on ? s.swOn : ''}`} onClick={flipSwitch} />
    </div>
  );
  const flipSwitch = (e: { currentTarget: HTMLButtonElement }) => {
    const key = e.currentTarget.dataset.key!;
    const on = key === 'allowEdits' ? !!setup.allowEdits : !!st[key];
    set(key, !on);
  };
  const theme = { row: s.settingRow, stepBtn: s.stepBtn, noLimit: s.noLimitBtn, noLimitOn: s.noLimitOn };
  const startOnce = (event: string) => {
    setStarting(true);
    emit(event, {});
    setTimeout(() => setStarting(false), 1500);
  };
  return (
    <div className={s.phone}>
      <div className={s.setupHead}>
        <button type="button" className={s.btnGhost} style={{ flex: 'none', width: 46, minHeight: 46, padding: 0 }} aria-label="Back to the menu" onClick={() => emit(LOBBY_EVENTS.backFromSetup, {})}>
          ‹
        </button>
        <h1 className={s.phoneTitle}>Quiplash</h1>
      </div>
      {(setup as { tooFew?: boolean }).tooFew ? <p className={s.needMorePhone}>Quiplash needs at least 4 players ({(setup as { participants?: number }).participants ?? players.length} here).</p> : null}
      <p className={s.small}>Everyone answers 2 prompts each round.</p>
      <div className={s.panel}>
        <p className={s.label}>Packs</p>
        {setup.packOptions.map((p) => {
          const on = chosen.has(p.id);
          const tones = chosen.get(p.id)?.tones ?? [...TONES];
          return (
            <div key={p.id}>
              <label className={s.packRow}>
                <span className={`${s.check1} ${on ? s.check1On : ''}`} aria-hidden="true">
                  ✓
                </span>
                <input type="checkbox" className="bb-sr-only" checked={on} onChange={() => togglePack(p.id)} />
                <span style={{ flex: 1 }}>{p.name.replace(/^Quiplash - /, '')}</span>
                <span className={s.small}>{p.cards}</span>
              </label>
              {on && p.language === 'ar' ? (
                <div className={s.toneChips}>
                  {TONES.map((t) => (
                    <button key={t} type="button" className={`${s.toneChip} ${tones.includes(t) ? s.toneOn : ''}`} aria-pressed={tones.includes(t)} onClick={() => toggleTone(p.id, t)}>
                      {tones.includes(t) ? '✓ ' : ''}
                      {t[0]!.toUpperCase() + t.slice(1)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className={s.panel}>
        <p className={s.label}>Rules</p>
        {stepper('rounds', 'Rounds (+ final)', 1, 3)}
        {stepper('finalVotes', 'Final round votes (5+ players)', 2, 3)}
        <p className={s.small}>Exactly 4 players: always 2 votes each</p>
        {sw('bonus', 'QUIPLASH! bonus', !!st.bonus)}
        {sw('showExample', 'Show example', !!st.showExample)}
        {sw('allowEdits', 'Allow edits after submit', !!setup.allowEdits)}
      </div>
      <div className={s.panel}>
        <p className={s.label}>Timers</p>
        <TimerSetting label="Writing time" value={st.writeSeconds} min={30} max={240} step={15} fallback={90} latest={() => current('writeSeconds')} onSet={(v) => set('writeSeconds', v)} theme={theme} />
        <TimerSetting label="Voting time" value={st.voteSeconds} min={5} max={60} step={5} fallback={15} latest={() => current('voteSeconds')} onSet={(v) => set('voteSeconds', v)} theme={theme} />
        {stepper('resultSeconds', 'Results on screen', 4, 20, 's')}
      </div>
      <Dock>
        {canStartNow ? (
          <button type="button" className={s.btnGhost} disabled={starting || !!(setup as { tooFew?: boolean }).tooFew} onClick={() => startOnce(LOBBY_EVENTS.startNow)}>
            Start now
          </button>
        ) : null}
        <button type="button" className={s.btnPrimary} disabled={!chosen.size || starting || !!(setup as { tooFew?: boolean }).tooFew} onClick={() => startOnce(LOBBY_EVENTS.start)}>
          Start ▶
        </button>
      </Dock>
    </div>
  );
}
