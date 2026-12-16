'use client';

import { GAME_EVENTS, LOBBY_EVENTS, type PublicPlayer } from '@board-batikh/shared';
import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Countdown } from '@/components/game/Countdown';
import { PauseBanner, useOnce, type Emit } from '@/components/game/PhoneGame';
import { ScoreCheckButton } from '@/components/game/ScoreCheck';
import { TimerChip, canAddTime } from '@/components/game/Timer';
import { TimerSetting } from '@/components/game/TimerSetting';
import { ChoiceSetting, SCOREBOARD_CHOICES_HALF } from '@/components/game/ChoiceSetting';
import type { GameScreenView, PlayerEngine } from '@/components/game/types';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { EAY, Icon, IndexCard, Polaroid, Stamp } from './EayArt';
import type { EayPlayerView, StatementView } from './types';
import s from './eay.module.css';
import { goKey } from '@/components/game/goKey';

type Send = (event: string, body?: Record<string, unknown>) => void;
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');
const MAX = { answer: 80, statement: 120, topic: 80, story: 200 } as const;

function Dock({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={s.dock} data-game="eay">{children}</div>, document.body);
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

function NextDock({ canNext, seq, send, label = 'Next ▶', waitingFor, extra, waitingText }: { canNext: boolean; seq: number; send: Send; label?: string; waitingFor?: string; extra?: ReactNode; waitingText?: string }) {
  const { busy, mark } = useOnce(seq);
  if (!canNext) return waitingText ? <p className={s.phoneSubCenter}>{waitingText}</p> : waitingFor ? <p className={s.phoneSubCenter}>Waiting for {waitingFor} to tap Next…</p> : null;
  return (
    <Dock>
      {extra}
      <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.next))}>
        {label}
      </button>
    </Dock>
  );
}

/** Debounced draft save (the engine auto-submits drafts when the timer ends). */
function useDraft(send: Send) {
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  return (payload: unknown) => {
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => send(GAME_EVENTS.draft, { payload }), 500);
  };
}

/**
 * Enough About You · phone (boards screens/eay/EAY-Phone-*). This phone receives ONLY its own view: its own
 * fake/truth while writing, the anonymous answers (own one marked) while voting, its own finale statements, its
 * own private Help topic and — in the tiebreaker — only its own picked story. Every action is re-validated.
 */
export function EayPhone({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const g = view.game?.game as EayPlayerView | undefined;
  const engine = view.game?.engine;
  const [tr, setTr] = useState(false);
  if (!g || !engine) return null;
  const finished = engine.finished ?? null;
  const players = view.players;
  const me = view.you?.playerId ?? '';
  const send: Send = (event, body = {}) => emit(event, { ...body, phaseId: engine.phaseId });
  const paused = view.overlay.kind === 'paused';
  const stickerUrl = (view.game as { stickerUrl?: string | null } | undefined)?.stickerUrl ?? null;
  const canAdd = canAddTime(view.timer);
  const subjectName = nameOf(players, g.subject);
  const score = view.you?.score ?? 0;
  const q = g.question;
  const qText = q ? (tr && q.textAr ? q.textAr : q.text) : '';
  const qDir = q ? (tr && q.textAr ? 'rtl' : q.dir) : 'ltr';
  const translate = q?.textAr ? (
    <button type="button" className={s.translate} onClick={() => setTr((v) => !v)} aria-pressed={tr}>
      {tr ? 'English' : 'عربي'}
    </button>
  ) : null;
  const questionCard = q ? (
    <IndexCard pin={EAY.red} dir={qDir}>
      <span className={s.cardKicker}>Question · subject: {subjectName}</span>
      <span className={s.phoneQuestion}>{qText}</span>
    </IndexCard>
  ) : null;

  let body: ReactNode = null;
  if (finished) body = <PhoneEnd g={g} players={players} me={me} score={score} finished={finished} stickerUrl={stickerUrl} emit={emit} seq={view.seq} />;
  else if (g.stage === 'intro') {
    const first = engine.canNext;
    body = (
      <>
        <Waiting title={first ? 'You’re the first subject' : 'Get ready'} sub={first ? 'Read the case file on the big screen, then tap Begin.' : `${nameOf(players, g.order[0])} is the first subject. Everyone is the subject once.`} />
        <NextDock canNext={engine.canNext} seq={view.seq} send={send} label="Begin ▶" />
      </>
    );
  } else if (g.stage === 'writing') {
    body = g.exhausted ? (
      <Waiting title="Finding a question…" sub="The host decides on the laptop." />
    ) : (
      <WriteAnswer key={`${g.round}`} g={g} engine={engine} seq={view.seq} send={send} paused={paused} canAdd={canAdd} question={questionCard} translate={translate} subjectName={subjectName} />
    );
  } else if (g.stage === 'voting') {
    body = g.isSubject ? (
      <>
        <Waiting title="They’re guessing about you" sub="Watch the big screen — who knows you best?" />
        {questionCard}
      </>
    ) : (
      <Vote g={g} engine={engine} seq={view.seq} send={send} paused={paused} question={questionCard} translate={translate} />
    );
  } else if (g.stage === 'reveal') {
    body = <Reveal g={g} me={me} players={players} />;
    body = (
      <>
        {body}
        <NextDock
          canNext={engine.canNext}
          seq={view.seq}
          send={send}
          waitingFor={subjectName}
          label={g.order.length > g.round ? 'Next round ▶' : 'Next ▶'}
          extra={<ScoreCheckButton can={!!g.canScoreCheck} open={!!g.scoreCheckOpen} onToggle={(open) => send(GAME_EVENTS.gameAction, { action: { type: 'scoreCheck', open } })} className={s.btnWhite} />}
        />
      </>
    );
  } else if (g.stage === 'scoreboard') {
    body = (
      <>
        <div className={s.waitBox}>
          <p className={s.label}>Your score</p>
          <b className={s.bigScore}>{score}</b>
          <p>{g.nextSubject ? `Next subject: ${nameOf(players, g.nextSubject)}` : 'Next: the Two Truths One Lie finale'}</p>
        </div>
        <NextDock canNext={engine.canNext} seq={view.seq} send={send} label="Continue ▶" waitingText="Standings · the next round starts by itself" />
      </>
    );
  } else if (g.stage === 'finaleWrite') {
    body = <FinaleWrite g={g} engine={engine} seq={view.seq} send={send} paused={paused} canAdd={canAdd} />;
  } else if (g.finale && (g.stage === 'finalePresent' || g.stage === 'finaleVote')) {
    const f = g.finale;
    const author = nameOf(players, f.author);
    if (f.isAuthor) {
      body = (
        <>
          <p className={s.roleLine}>{g.stage === 'finalePresent' ? 'Your turn to present' : 'They’re voting on your statements'}</p>
          <div className={s.list}>
            {(f.mine ?? []).map((x) => (
              <div key={x.id} className={s.stCard}>
                <IndexCard pin={x.lie ? EAY.red : '#2e6db4'} dir={x.dir}>
                  {x.text}
                </IndexCard>
                {x.lie ? <b className={s.yourLie}>your lie</b> : null}
              </div>
            ))}
          </div>
          {g.stage === 'finalePresent' ? <PresentDone seq={view.seq} send={send} paused={paused} /> : null}
        </>
      );
    } else if (g.stage === 'finalePresent') {
      body = (
        <>
          <Waiting title={`${author} is presenting`} sub="Listen, ask questions out loud — then pick the lie." />
          <div className={s.list}>
            {(f.statements ?? []).map((x) => (
              <IndexCard key={x.id} pin="#2e6db4" dir={x.dir}>
                {x.text}
              </IndexCard>
            ))}
          </div>
        </>
      );
    } else {
      body = <FinaleVote key={`${f.setIndex}`} g={g} engine={engine} seq={view.seq} send={send} paused={paused} author={author} />;
    }
  } else if (g.finale && g.stage === 'finaleReveal') {
    const f = g.finale;
    const pts = f.points?.[me] ?? 0;
    body = f.statements ? (
      <>
        <h1 className={s.phoneBig}>{pts > 0 ? `+${pts}` : '0'}</h1>
        <p className={s.phoneSubCenter}>{f.isAuthor ? `You fooled ${pts} ${pts === 1 ? 'person' : 'people'}` : f.myVote && f.statements.find((x) => x.id === f.myVote)?.lie ? 'You found the lie!' : f.myVote ? 'Fooled! That one was true.' : 'No vote this time.'}</p>
        <StatementList statements={f.statements} players={players} mine={f.myVote ?? null} />
        <NextDock canNext={engine.canNext} seq={view.seq} send={send} waitingFor={nameOf(players, f.author)} />
      </>
    ) : (
      <>
        <Waiting title="Time for the reveal" />
        <NextDock canNext={engine.canNext} seq={view.seq} send={send} />
      </>
    );
  } else if (g.finale && g.stage === 'discussion' && g.finale.discussion) {
    body = <Discussion g={g} players={players} seq={view.seq} send={send} />;
  } else if (g.tiebreak) {
    body = <Tiebreak g={g} me={me} engine={engine} players={players} seq={view.seq} send={send} paused={paused} canAdd={canAdd} />;
  }

  const showTimer = !finished && ['writing', 'voting', 'finaleWrite', 'finaleVote', 'finalePresent', 'tbVote'].includes(g.stage) && view.timer.kind !== 'none';
  return (
    <div className={s.phone}>
      <PauseBanner view={view} receivedAt={receivedAt} onResume={() => emit(GAME_EVENTS.resume, {})} />
      {showTimer ? (
        <div className={s.phoneHead}>
          <span className={s.label}>{g.stage === 'voting' || g.stage === 'finaleVote' || g.stage === 'tbVote' ? 'Voting' : g.stage === 'finalePresent' ? 'Presenting' : 'Writing'}</span>
          <TimerChip timer={view.timer} receivedAt={receivedAt} />
        </div>
      ) : null}
      <div key={`${g.stage}:${g.round}:${g.finale?.setIndex ?? ''}:${g.tiebreak?.teller ?? ''}`} className={`bb-phone-enter ${s.phoneBody}`}>
        {body}
      </div>
      {view.overlay.kind === 'countdown' ? <Countdown endsAt={view.overlay.endsAt} serverNow={view.overlay.serverNow} receivedAt={receivedAt} size="phone" /> : null}
    </div>
  );
}

function WriteAnswer({ g, engine, seq, send, paused, canAdd, question, translate, subjectName }: { g: EayPlayerView; engine: PlayerEngine; seq: number; send: Send; paused: boolean; canAdd: boolean; question: ReactNode; translate: ReactNode; subjectName: string }) {
  const draft = (engine.yourDraft ?? engine.yourSubmission) as { text?: string } | undefined;
  const [text, setText] = useState(draft?.text ?? '');
  const { busy, mark } = useOnce(seq);
  const save = useDraft(send);
  const truth = g.isSubject;
  if (engine.submitted) {
    return (
      <>
        <Waiting title="Filed ✓" sub={truth ? 'Your truth is in. Now wait for the fakes…' : 'Your fake is in. Waiting for the others…'} />
        {question}
        {engine.canEdit ? (
          <Dock>
            <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.edit))}>
              Edit
            </button>
          </Dock>
        ) : null}
      </>
    );
  }
  return (
    <>
      <p className={`${s.roleLine} ${truth ? s.roleTruth : s.roleFake}`}>
        <Icon name={truth ? 'target' : 'mask'} size={26} /> {truth ? 'You’re the subject' : 'Fake it'}
      </p>
      {question}
      {translate}
      <label className={s.fieldLabel} htmlFor="eay-answer">
        {truth ? 'Write the truth' : `Write a fake — as if you were ${subjectName}`}
      </label>
      <textarea id="eay-answer" className={s.input} dir="auto" maxLength={MAX.answer} value={text} placeholder={truth ? 'The real answer…' : 'Something believable…'} onChange={(e) => (setText(e.target.value), save({ text: e.target.value }))} />
      <span className={s.counter}>
        {text.length} / {MAX.answer}
      </span>
      {canAdd ? (
        <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
          +30s
        </button>
      ) : null}
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={busy || paused || !text.trim()} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { text: text.trim() } }))}>
          {paused ? 'Send after resume' : 'Submit ▶'}
        </button>
      </Dock>
    </>
  );
}

function Vote({ g, engine, seq, send, paused, question, translate }: { g: EayPlayerView; engine: PlayerEngine; seq: number; send: Send; paused: boolean; question: ReactNode; translate: ReactNode }) {
  const mine = (engine.yourSubmission ?? engine.yourDraft) as { answer?: string } | undefined;
  const [sel, setSel] = useState<string | null>(mine?.answer ?? null);
  const { busy, mark } = useOnce(seq);
  const valid = sel && g.answers.some((a) => a.id === sel && !a.mine) ? sel : null;
  const num = valid ? g.answers.findIndex((a) => a.id === valid) + 1 : 0;
  if (engine.submitted) {
    return (
      <>
        <Waiting title="Locked in ✓" sub={`You picked #${g.answers.findIndex((a) => a.id === mine?.answer) + 1}. Reveal when everyone has voted.`} />
        {engine.canEdit ? (
          <Dock>
            <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.edit))}>
              Change vote
            </button>
          </Dock>
        ) : null}
      </>
    );
  }
  return (
    <>
      <h1 className={s.phoneTitle}>Which is real?</h1>
      {question}
      {translate}
      <div className={s.list} role="radiogroup" aria-label="Answers">
        {g.answers.map((a, i) => (
          <button
            key={a.id}
            type="button"
            role="radio"
            aria-checked={valid === a.id}
            disabled={a.mine}
            className={`${s.pick} ${valid === a.id ? s.pickOn : ''} ${a.mine ? s.pickMine : ''}`}
            onClick={() => (setSel(a.id), send(GAME_EVENTS.draft, { payload: { answer: a.id } }))}
          >
            <span className={s.indexNum}>#{i + 1}</span>
            <span className={s.pickText} dir={a.dir}>
              {a.text}
            </span>
            {a.mine ? <em className={s.yours}>yours</em> : null}
          </button>
        ))}
      </div>
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={!valid || busy || paused} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { answer: valid } }))}>
          {paused ? 'After resume' : valid ? `Lock in #${num} ▶` : 'Pick one'}
        </button>
      </Dock>
    </>
  );
}

function Reveal({ g, me, players }: { g: EayPlayerView; me: string; players: PublicPlayer[] }) {
  const pts = g.roundPoints?.[me] ?? 0;
  const truth = g.answers.find((a) => a.truth);
  const myFake = g.answers.find((a) => a.author === me && !a.truth);
  const picked = g.answers.find((a) => a.voters?.includes(me));
  const line = g.isSubject
    ? `${truth?.voters?.length ?? 0} found your truth`
    : picked?.truth
      ? `You found the truth${myFake?.voters?.length ? ` · your fake fooled ${myFake.voters.length}` : ''}`
      : picked
        ? `Fooled by ${nameOf(players, picked.author)}${myFake?.voters?.length ? ` · your fake fooled ${myFake.voters.length}` : ''}`
        : myFake?.voters?.length
          ? `Your fake fooled ${myFake.voters.length}`
          : 'No points this round';
  return (
    <>
      <h1 className={s.phoneBig}>{pts > 0 ? `+${pts}` : '0'}</h1>
      <p className={s.phoneSubCenter}>{line}</p>
      {truth ? (
        <div className={s.stCard}>
          <IndexCard pin={EAY.green} dir={truth.dir} className={s.truthCard}>
            {truth.text}
          </IndexCard>
          <Stamp kind="truth" className={s.phoneStamp} />
        </div>
      ) : null}
    </>
  );
}

function StatementList({ statements, players, mine }: { statements: StatementView[]; players: PublicPlayer[]; mine: string | null }) {
  const map = new Map(players.map((p) => [p.id, p]));
  return (
    <div className={s.list}>
      {statements.map((x) => (
        <div key={x.id} className={`${s.stCard} ${mine === x.id ? s.stMine : ''}`}>
          <IndexCard pin={x.lie ? EAY.red : EAY.green} dir={x.dir}>
            {x.text}
          </IndexCard>
          {x.lie !== undefined ? <Stamp kind={x.lie ? 'lie' : 'true'} className={s.phoneStamp} /> : null}
          {x.voters?.length ? (
            <span className={s.phoneVoters}>
              {x.voters.map((v) => {
                const p = map.get(v);
                return p ? <Avatar key={v} name={p.name} color={p.color} photoUrl={p.photoUrl} size={26} outline={2} /> : null;
              })}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function HelpButton({ g, seq, send }: { g: EayPlayerView; seq: number; send: Send }) {
  const { busy, mark } = useOnce(seq);
  return (
    <>
      <button type="button" className={s.helpBtn} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'helpTopic' } }))}>
        <Icon name="bulb" size={22} /> Help · random topic
      </button>
      {g.help ? (
        <div className={s.helpNote} dir={g.help.dir}>
          <small>Idea (only you see this)</small>
          <b>{g.help.text}</b>
          {g.help.textAr ? <span dir="rtl">{g.help.textAr}</span> : null}
        </div>
      ) : null}
    </>
  );
}

function FinaleWrite({ g, engine, seq, send, paused, canAdd }: { g: EayPlayerView; engine: PlayerEngine; seq: number; send: Send; paused: boolean; canAdd: boolean }) {
  const draft = (engine.yourDraft ?? engine.yourSubmission) as { statements?: string[]; lie?: number } | undefined;
  const [st, setSt] = useState<string[]>(draft?.statements ?? ['', '', '']);
  const [lie, setLie] = useState<number | null>(typeof draft?.lie === 'number' ? draft.lie : null);
  const { busy, mark } = useOnce(seq);
  const save = useDraft(send);
  const ready = st.every((x) => x.trim()) && lie !== null;
  if (engine.submitted) {
    return (
      <>
        <Waiting title="Filed ✓" sub="Waiting for everyone’s two truths and a lie…" />
        {engine.canEdit ? (
          <Dock>
            <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.edit))}>
              Edit
            </button>
          </Dock>
        ) : null}
      </>
    );
  }
  const update = (i: number, v: string) => {
    const next = st.map((x, k) => (k === i ? v : x));
    setSt(next);
    save({ statements: next, lie: lie ?? -1 });
  };
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>Two Truths One Lie</h1>
        <p className={s.phoneSub}>About yourself · mark the lie</p>
      </div>
      {st.map((x, i) => (
        <div key={i} className={s.stField}>
          <div className={s.stHead}>
            <label className={s.label} htmlFor={`eay-st-${i}`}>
              Statement {i + 1}
            </label>
            <button type="button" className={`${s.lieBtn} ${lie === i ? s.lieBtnOn : ''}`} aria-pressed={lie === i} onClick={() => (setLie(i), save({ statements: st, lie: i }))}>
              {lie === i ? (
                <>
                  <Icon name="check" size={16} /> The lie
                </>
              ) : (
                'Mark as lie'
              )}
            </button>
          </div>
          <textarea id={`eay-st-${i}`} className={`${s.input} ${lie === i ? s.inputLie : ''}`} dir="auto" maxLength={MAX.statement} value={x} onChange={(e) => update(i, e.target.value)} />
        </div>
      ))}
      <HelpButton g={g} seq={seq} send={send} />
      {canAdd ? (
        <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
          +30s
        </button>
      ) : null}
      <Dock>
        <button type="button" className={s.btnGreen} disabled={!ready || busy || paused} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { statements: st.map((x) => x.trim()), lie } }))}>
          {paused ? 'After resume' : lie === null ? 'Mark the lie' : 'Submit ▶'}
        </button>
      </Dock>
    </>
  );
}

function PresentDone({ seq, send, paused }: { seq: number; send: Send; paused: boolean }) {
  const { busy, mark } = useOnce(seq);
  return (
    <Dock>
      <button type="button" className={s.btnGreen} disabled={busy || paused} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'presentDone' } }))}>
        Done ✓
      </button>
    </Dock>
  );
}

function FinaleVote({ g, engine, seq, send, paused, author }: { g: EayPlayerView; engine: PlayerEngine; seq: number; send: Send; paused: boolean; author: string }) {
  const mine = (engine.yourSubmission ?? engine.yourDraft) as { statement?: string } | undefined;
  const [sel, setSel] = useState<string | null>(mine?.statement ?? null);
  const { busy, mark } = useOnce(seq);
  const ballot = g.finale?.ballot ?? [];
  const valid = sel && ballot.some((x) => x.id === sel) ? sel : null;
  if (engine.submitted) return <Waiting title="Locked in ✓" sub="The lie is revealed when everyone has voted." />;
  return (
    <>
      <h1 className={s.phoneTitle}>Which is {author}’s lie?</h1>
      <div className={s.list} role="radiogroup" aria-label="Statements">
        {ballot.map((x, i) => (
          <button key={x.id} type="button" role="radio" aria-checked={valid === x.id} className={`${s.pick} ${valid === x.id ? s.pickOn : ''}`} onClick={() => (setSel(x.id), send(GAME_EVENTS.draft, { payload: { statement: x.id } }))}>
            <span className={s.indexNum}>#{i + 1}</span>
            <span className={s.pickText} dir={x.dir}>
              {x.text}
            </span>
          </button>
        ))}
      </div>
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={!valid || busy || paused} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { statement: valid } }))}>
          {paused ? 'After resume' : valid ? 'That’s the lie ▶' : 'Pick the lie'}
        </button>
      </Dock>
    </>
  );
}

function Discussion({ g, players, seq, send }: { g: EayPlayerView; players: PublicPlayer[]; seq: number; send: Send }) {
  const { busy, mark } = useOnce(seq);
  const d = g.finale!.discussion!;
  const page = d.page;
  const act = (type: string) => (mark(), send(GAME_EVENTS.gameAction, { action: { type, page } }));
  return (
    <>
      <div className={s.discussHead}>
        <Polaroid player={players.find((p) => p.id === d.author)} size={86} tilt={-3} />
        <div>
          <h1 className={s.phoneTitle}>{nameOf(players, d.author)}’s file</h1>
          <p className={s.phoneSub}>
            Page {page + 1} of {d.pages} · discuss!
          </p>
        </div>
      </div>
      <StatementList statements={d.statements} players={players} mine={null} />
      <Dock>
        <button type="button" className={s.btnWhite} aria-label="Previous player" disabled={busy || page === 0} onClick={() => act('browsePrev')}>
          <Icon name="arrowL" />
        </button>
        <button type="button" className={s.btnWhite} aria-label="Next player" disabled={busy || page >= d.pages - 1} onClick={() => act('browseNext')}>
          <Icon name="arrowR" />
        </button>
        <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => act('finishDiscussion')}>
          Finish ▶
        </button>
      </Dock>
    </>
  );
}

function Tiebreak({ g, me, engine, players, seq, send, paused, canAdd }: { g: EayPlayerView; me: string; engine: PlayerEngine; players: PublicPlayer[]; seq: number; send: Send; paused: boolean; canAdd: boolean }) {
  const tb = g.tiebreak!;
  const tiedNames = tb.tied.map((t) => nameOf(players, t)).join(' & ');
  if (g.stage === 'tbWrite') return tb.isTied ? <TbWrite g={g} engine={engine} seq={seq} send={send} paused={paused} /> : <Waiting title="TIE! Would I Lie to You?" sub={`${tiedNames} are writing their stories…`} />;
  if (g.stage === 'tbStory') {
    if (tb.teller === me && tb.myStory) return <TellStory g={g} seq={seq} send={send} paused={paused} />;
    return (
      <>
        <Waiting title={`${nameOf(players, tb.teller)} is telling a story`} sub="Listen and ask questions out loud. Is it true?">
          <p className={s.topicLine} dir={tb.topics?.[tb.teller ?? '']?.dir ?? 'auto'}>
            Topic: {tb.topics?.[tb.teller ?? '']?.text}
          </p>
        </Waiting>
        {tb.isTied && tb.myStory ? (
          <div className={s.myStoryMini}>
            <small>Your story (only you see this) · {tb.myStory.isTrue ? 'TRUE' : 'LIE'}</small>
            <span dir="auto">{tb.myStory.text}</span>
          </div>
        ) : null}
      </>
    );
  }
  if (g.stage === 'tbVote') return tb.isTied ? <Waiting title="They’re voting on your stories" sub="Who did you fool?" /> : <TbVote g={g} engine={engine} players={players} seq={seq} send={send} paused={paused} canAdd={canAdd} />;
  const rv = tb.reveal;
  return (
    <>
      <h1 className={s.phoneTitle}>{(rv?.winners ?? []).map((w) => nameOf(players, w)).join(' & ')} {(rv?.winners.length ?? 0) > 1 ? 'win the tie!' : 'wins the tie!'}</h1>
      <div className={s.list}>
        {(rv?.stories ?? []).map((st) => (
          <div key={st.player} className={s.stCard}>
            <IndexCard pin={st.isTrue ? EAY.green : EAY.red}>
              <span className={s.cardKicker}>
                {nameOf(players, st.player)} · fooled {st.count}
              </span>
              {st.text}
            </IndexCard>
            <Stamp kind={st.isTrue ? 'true' : 'lie'} className={s.phoneStamp} />
          </div>
        ))}
      </div>
      <NextDock canNext={engine.canNext} seq={seq} send={send} waitingFor={nameOf(players, tb.tied[0])} />
    </>
  );
}

function TbWrite({ g, engine, seq, send, paused }: { g: EayPlayerView; engine: PlayerEngine; seq: number; send: Send; paused: boolean }) {
  const draft = (engine.yourDraft ?? engine.yourSubmission) as { topic?: string; truth?: string; lie?: string } | undefined;
  const [topic, setTopic] = useState(draft?.topic ?? '');
  const [truth, setTruth] = useState(draft?.truth ?? '');
  const [lie, setLie] = useState(draft?.lie ?? '');
  const { busy, mark } = useOnce(seq);
  const submitBtn = useRef<HTMLButtonElement>(null);
  const save = useDraft(send);
  if (engine.submitted) return <Waiting title="Filed ✓" sub="The game picks one of your two stories — only you will know which." />;
  const ok = topic.trim() && truth.trim() && lie.trim();
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>TIE! Would I Lie to You?</h1>
        <p className={s.phoneSub}>Pick a topic · write one true story and one lie</p>
      </div>
      <label className={s.label} htmlFor="eay-topic">
        Topic
      </label>
      <input id="eay-topic" className={s.input} dir="auto" maxLength={MAX.topic} value={topic} onChange={(e) => (setTopic(e.target.value), save({ topic: e.target.value, truth, lie }))} onKeyDown={(e) => goKey(e, submitBtn)} />
      <HelpButton g={g} seq={seq} send={send} />
      <label className={s.label} htmlFor="eay-true">
        True story
      </label>
      <textarea id="eay-true" className={s.input} dir="auto" maxLength={MAX.story} value={truth} onChange={(e) => (setTruth(e.target.value), save({ topic, truth: e.target.value, lie }))} />
      <label className={s.label} htmlFor="eay-lie">
        The lie
      </label>
      <textarea id="eay-lie" className={`${s.input} ${s.inputLie}`} dir="auto" maxLength={MAX.story} value={lie} onChange={(e) => (setLie(e.target.value), save({ topic, truth, lie: e.target.value }))} />
      <Dock>
        <button ref={submitBtn} type="button" className={s.btnGreen} disabled={!ok || busy || paused} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { topic: topic.trim(), truth: truth.trim(), lie: lie.trim() } }))}>
          {paused ? 'After resume' : 'Submit ▶'}
        </button>
      </Dock>
    </>
  );
}

function TellStory({ g, seq, send, paused }: { g: EayPlayerView; seq: number; send: Send; paused: boolean }) {
  const { busy, mark } = useOnce(seq);
  const st = g.tiebreak!.myStory!;
  return (
    <>
      <p className={s.roleLine}>
        <Icon name="mic" size={26} /> Your turn — tell this story
      </p>
      <div className={s.stCard}>
        <IndexCard pin={st.isTrue ? EAY.green : EAY.red}>
          <span className={s.cardKicker}>Topic: {st.topic}</span>
          {st.text}
        </IndexCard>
        <Stamp kind={st.isTrue ? 'true' : 'lie'} className={s.phoneStamp} />
      </div>
      <p className={s.phoneSubCenter}>{st.isTrue ? 'It’s true — make it sound convincing.' : 'It’s a lie — sell it!'} Only you see this.</p>
      <Dock>
        <button type="button" className={s.btnGreen} disabled={busy || paused} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'storyDone' } }))}>
          Done ✓
        </button>
      </Dock>
    </>
  );
}

function TbVote({ g, engine, players, seq, send, paused, canAdd }: { g: EayPlayerView; engine: PlayerEngine; players: PublicPlayer[]; seq: number; send: Send; paused: boolean; canAdd: boolean }) {
  const tb = g.tiebreak!;
  const mine = (engine.yourSubmission ?? engine.yourDraft) as { votes?: Record<string, 'true' | 'lie'> } | undefined;
  const [votes, setVotes] = useState<Record<string, 'true' | 'lie'>>(mine?.votes ?? {});
  const { busy, mark } = useOnce(seq);
  const tellers = tb.tied.filter((t) => tb.topics?.[t]);
  const ready = tellers.every((t) => votes[t]);
  if (engine.submitted) return <Waiting title="Locked in ✓" sub="Nothing is revealed until everyone has voted." />;
  const set = (t: string, v: 'true' | 'lie') => {
    const next = { ...votes, [t]: v };
    setVotes(next);
    send(GAME_EVENTS.draft, { payload: { votes: next } });
  };
  return (
    <>
      <h1 className={s.phoneTitle}>True or lie?</h1>
      {tellers.map((t) => (
        <div key={t} className={s.tbVoteRow}>
          <div className={s.tbWho}>
            <Polaroid player={players.find((p) => p.id === t)} size={60} tilt={-2} />
            <span dir={tb.topics?.[t]?.dir ?? 'auto'}>{tb.topics?.[t]?.text}</span>
          </div>
          <div className={s.tbBtns} role="radiogroup" aria-label={`${nameOf(players, t)}’s story`}>
            <button type="button" role="radio" aria-checked={votes[t] === 'true'} className={`${s.tfBtn} ${votes[t] === 'true' ? s.tfTrue : ''}`} onClick={() => set(t, 'true')}>
              True
            </button>
            <button type="button" role="radio" aria-checked={votes[t] === 'lie'} className={`${s.tfBtn} ${votes[t] === 'lie' ? s.tfLie : ''}`} onClick={() => set(t, 'lie')}>
              Lie
            </button>
          </div>
        </div>
      ))}
      {canAdd ? (
        <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
          +30s
        </button>
      ) : null}
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={!ready || busy || paused} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { votes } }))}>
          {paused ? 'After resume' : 'Lock in ▶'}
        </button>
      </Dock>
    </>
  );
}

function PhoneEnd({ g, players, me, score, finished, stickerUrl, emit, seq }: { g: EayPlayerView; players: PublicPlayer[]; me: string; score: number; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null; emit: Emit; seq: number }) {
  const { busy, mark } = useOnce(seq);
  const won = finished.winners.includes(me) && !finished.cancelled;
  const mine = players.find((p) => p.id === me);
  const sticker = photoSrc(stickerUrl);
  const fooled = g.myRounds.reduce((n, r) => n + r.fooled, 0);
  const found = g.myRounds.filter((r) => r.found).length;
  const asSubject = g.myRounds.find((r) => r.wasSubject);
  return (
    <>
      <span className={s.myAvatar}>
        <Polaroid player={mine} size={104} tilt={-3}>
          {won ? <Stamp kind="closed" className={s.closedSmall} /> : null}
        </Polaroid>
        {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
        {won && sticker ? <img className={s.mySticker} src={sticker} alt="Enough About You sticker" /> : null}
      </span>
      {won ? <p className={s.gold}>You won</p> : null}
      <h1 className={s.phoneBig} style={{ fontSize: won ? 34 : 26 }}>
        {finished.cancelled ? 'Game cancelled' : won ? 'Case closed' : `${finished.winners.map((id) => nameOf(players, id)).join(' & ') || 'Nobody'} won`}
      </h1>
      <p className={s.phoneSubCenter}>{won ? `${score} points · the Enough About You sticker is yours` : `You finished with ${score} point${score === 1 ? '' : 's'}`}</p>
      <div className={s.stats}>
        <div>
          <b>{fooled}</b>
          <span>people fooled</span>
        </div>
        <div>
          <b>{found}</b>
          <span>times you found the truth</span>
        </div>
        {asSubject ? (
          <div>
            <b>+{asSubject.points}</b>
            <span>as the subject</span>
          </div>
        ) : null}
      </div>
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), emit(GAME_EVENTS.backToMenu, {}))}>
          Back to menu
        </button>
      </Dock>
    </>
  );
}

const STYLES = [
  ['quick', 'A · Quick', 'One set at a time, vote on your phone'],
  ['discussion', 'B · Quick + discussion', 'Then browse every answer together'],
  ['presenting', 'C · Presenting', 'Explain your three out loud first'],
] as const;

/** Phone · Enough About You setup: manila sections (Packs · Finale style A/B/C · Timers). Others wait. */
export function EaySetupPhone({ setup, isOwner, ownerName, canStartNow, players, emit }: { setup: HerdSetupView; isOwner: boolean; ownerName: string; canStartNow: boolean; players: PublicPlayer[]; emit: Emit }) {
  const st = setup.settings as Record<string, unknown>;
  const [starting, setStarting] = useState(false);
  const sent = useRef<Record<string, { v: unknown } | undefined>>({});
  if (!isOwner) {
    return (
      <div className={s.phone}>
        <Waiting title={`${ownerName} is setting up Enough About You…`} sub="Look at the big screen. Your phone switches when the game starts.">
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
  const chosen = new Set((setup.packs ?? []).map((p) => p.pack));
  const togglePack = (id: string) => {
    const pending = sent.current.packs?.v as { pack: string }[] | undefined;
    const base = pending ? new Set(pending.map((p) => p.pack)) : chosen;
    const next = base.has(id) ? [...base].filter((x) => x !== id) : [...base, id];
    set('packs', next.map((pack) => ({ pack })));
  };
  const theme = { row: s.settingRow, stepBtn: s.stepBtn, noLimit: s.noLimitBtn, noLimitOn: s.noLimitOn };
  const startOnce = (event: string) => {
    setStarting(true);
    emit(event, {});
    setTimeout(() => setStarting(false), 1500);
  };
  const style = String(st.finaleStyle ?? 'quick');
  const afterEach = st.revealTiming === 'afterEach';
  return (
    <div className={s.phone}>
      <div className={s.setupHead}>
        <button type="button" className={s.btnWhite} style={{ flex: 'none', width: 46, padding: 0 }} aria-label="Back to the menu" onClick={() => emit(LOBBY_EVENTS.backFromSetup, {})}>
          ‹
        </button>
        <h1 className={s.phoneTitle}>Enough About You</h1>
      </div>
      <div className={s.panel}>
        <p className={s.label}>Packs</p>
        {setup.packOptions.map((p) => (
          <label key={p.id} className={s.packRow}>
            <span className={`${s.check1} ${chosen.has(p.id) ? s.check1On : ''}`} aria-hidden="true">
              ✓
            </span>
            <input type="checkbox" className="bb-sr-only" checked={chosen.has(p.id)} onChange={() => togglePack(p.id)} />
            <span style={{ flex: 1 }}>{p.name.replace(/^Enough About You - /, '')}</span>
            <span className={s.phoneSub}>{p.cards}</span>
          </label>
        ))}
      </div>
      <div className={s.panel}>
        <p className={s.label}>Finale style</p>
        <div className={s.styleList} role="radiogroup" aria-label="Finale style">
          {STYLES.map(([key, label, hint]) => (
            <button key={key} type="button" role="radio" aria-checked={style === key} className={`${s.styleOpt} ${style === key ? s.styleOn : ''}`} onClick={() => set('finaleStyle', key)}>
              <b>{label}</b>
              <span>{hint}</span>
            </button>
          ))}
        </div>
        {style === 'presenting' ? (
          <div className={s.settingRow}>
            <span>Reveal</span>
            <span className={s.segment}>
              <button type="button" aria-pressed={afterEach} className={afterEach ? s.segOn : ''} onClick={() => set('revealTiming', 'afterEach')}>
                After each
              </button>
              <button type="button" aria-pressed={!afterEach} className={!afterEach ? s.segOn : ''} onClick={() => set('revealTiming', 'afterEveryone')}>
                After everyone
              </button>
            </span>
          </div>
        ) : null}
      </div>
      <div className={s.panel}>
        <p className={s.label}>Timers</p>
        <TimerSetting label="Writing time" value={st.writeSeconds} min={15} max={180} step={15} fallback={60} latest={() => current('writeSeconds')} onSet={(v) => set('writeSeconds', v)} theme={theme} />
        <TimerSetting label="Voting time" value={st.voteSeconds} min={5} max={90} step={5} fallback={20} latest={() => current('voteSeconds')} onSet={(v) => set('voteSeconds', v)} theme={theme} />
        <TimerSetting label="Finale writing" value={st.finaleWriteSeconds} min={30} max={600} step={30} fallback={120} latest={() => current('finaleWriteSeconds')} onSet={(v) => set('finaleWriteSeconds', v)} theme={theme} />
        <TimerSetting label="Finale vote (per set)" value={st.finaleVoteSeconds} min={5} max={60} step={5} fallback={10} latest={() => current('finaleVoteSeconds')} onSet={(v) => set('finaleVoteSeconds', v)} theme={theme} />
        {style === 'presenting' ? <TimerSetting label="Presenting time" value={st.presentSeconds} min={30} max={300} step={30} fallback={120} latest={() => current('presentSeconds')} onSet={(v) => set('presentSeconds', v)} theme={theme} /> : null}
        <TimerSetting label="Tiebreak vote (per tied player)" value={st.tiebreakVoteSeconds} min={5} max={60} step={5} fallback={10} latest={() => current('tiebreakVoteSeconds')} onSet={(v) => set('tiebreakVoteSeconds', v)} theme={theme} />
        <div className={s.settingRow}>
          <span>Show example</span>
          <button type="button" role="switch" aria-checked={!!st.showExample} aria-label="Show example" className={`${s.sw} ${st.showExample ? s.swOn : ''}`} onClick={() => set('showExample', !st.showExample)} />
        </div>
        <div className={s.settingRow}>
          <span>Allow edits after submit</span>
          <button type="button" role="switch" aria-checked={!!setup.allowEdits} aria-label="Allow edits after submit" className={`${s.sw} ${setup.allowEdits ? s.swOn : ''}`} onClick={() => set('allowEdits', !setup.allowEdits)} />
        </div>
        <ChoiceSetting label="Scoreboard" value={st.scoreboardEvery} options={SCOREBOARD_CHOICES_HALF} onSet={(v) => set('scoreboardEvery', v)} hint="Standings appear by themselves at these points · Score Check is always available on a result" />
      </div>
      <Dock>
        {canStartNow ? (
          <button type="button" className={s.btnWhite} disabled={starting || !!(setup as { tooFew?: boolean }).tooFew} onClick={() => startOnce(LOBBY_EVENTS.startNow)}>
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
