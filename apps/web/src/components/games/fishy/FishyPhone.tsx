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
import { Fish, FISHY, QuestionCard } from './FishyArt';
import type { FishyPlayerView } from './types';
import s from './fishy.module.css';
import { goKey } from '@/components/game/goKey';

type Send = (event: string, body?: Record<string, unknown>) => void;
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');

function Dock({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={s.dock} data-game="fishy">{children}</div>, document.body);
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
 * Sounds Fishy · phone (boards screens/fishy/Fishy-Phone-*). This phone receives ONLY its own view: its own
 * secret role, the real answer only if it is a fish (Kipper or Red Herring), the Guesser's private options.
 * Nobody receives another player's role. Every action is validated again on the server.
 */
export function FishyPhone({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const g = view.game?.game as FishyPlayerView | undefined;
  const engine = view.game?.engine;
  const finished = engine?.finished ?? null;
  const [tr, setTr] = useState(false);
  if (!g || !engine) return null;
  const players = view.players;
  const me = view.you?.playerId ?? '';
  const send: Send = (event, body = {}) => emit(event, { ...body, phaseId: engine.phaseId });
  const paused = view.overlay.kind === 'paused';
  const stickerUrl = (view.game as { stickerUrl?: string | null } | undefined)?.stickerUrl ?? null;
  const canAdd = canAddTime(view.timer);
  const leadName = nameOf(players, g.guessers[0]);
  const score = view.you?.score ?? 0;
  const hasAr = !!(g.question?.textAr || g.answerAr);
  const translate = hasAr ? (
    <button type="button" className={s.translate} onClick={() => setTr((v) => !v)} aria-pressed={tr}>
      {tr ? 'English' : 'عربي'}
    </button>
  ) : null;
  const qText = g.question ? (tr && g.question.textAr ? g.question.textAr : g.question.text) : '';
  const qDir = g.question ? (tr && g.question.textAr ? 'rtl' : g.question.dir) : 'ltr';
  const answer = tr && g.answerAr ? g.answerAr : g.answer;

  let body: ReactNode;
  if (finished) body = <PhoneEnd g={g} players={players} me={me} score={score} finished={finished} stickerUrl={stickerUrl} emit={emit} seq={view.seq} />;
  else if (g.stage === 'intro') body = <Intro g={g} players={players} canNext={engine.canNext} seq={view.seq} onBegin={() => send(GAME_EVENTS.next)} />;
  else if (g.stage === 'choosing') body = g.isLead ? <GuesserPick g={g} seq={view.seq} send={send} paused={paused} /> : <Waiting title={g.tiebreak ? 'Tie! Getting a question…' : g.special ? `Tiebreaker! ${leadName} is choosing a question…` : `${leadName} is choosing a question…`} sub="Get ready — you might be the Kipper." />;
  else if (g.stage === 'writing') body = g.isWriter ? <PersonalWrite engine={engine} seq={view.seq} send={send} paused={paused} canAdd={canAdd} /> : <Waiting title={`${nameOf(players, g.writer)} is writing a question…`} sub="A personal question with its real answer." />;
  else if (g.stage === 'thinking') {
    body = g.isGuesser ? (
      <>
        <p className={s.roleLine}>{g.tiebreak ? 'Tie! You guess too' : g.special ? 'Tiebreak Guesser — your points decide nothing, the fish fight for the win' : 'You’re the Guesser'}</p>
        {g.question ? <QuestionCard text={qText} dir={qDir} size="phone" /> : null}
        {translate}
        <p className={s.phoneSub}>The fish are thinking. Next you pick who talks.</p>
        {engine.canNext ? (
          <Dock>
            <button type="button" className={s.btnPrimary} onClick={() => send(GAME_EVENTS.next)}>
              Start the answers ▶
            </button>
          </Dock>
        ) : null}
      </>
    ) : (
      <RoleCard g={g} qText={qText} qDir={qDir} answer={answer} translate={translate} canAdd={canAdd} send={send} />
    );
  } else if (g.stage === 'answers') {
    body = g.isLead ? <GuesserTalk g={g} players={players} seq={view.seq} send={send} /> : g.isGuesser ? <Waiting title="Listen" sub={`${leadName} picks who talks next.`} /> : (
      <>
        {g.speaker === me ? (
          <div className={s.talkNow}>
            <h2>Your turn to talk</h2>
            <p>{g.role === 'kipper' ? 'Say the real answer.' : 'Say your fake answer — make it believable.'}</p>
          </div>
        ) : (
          <Waiting title={g.speaker ? `${nameOf(players, g.speaker)} is talking` : 'Listen'} sub={g.fish.find((f) => f.id === me)?.spoken ? 'You’ve answered.' : `${leadName} picks who talks next.`} />
        )}
        <RoleMini g={g} answer={answer} translate={translate} />
      </>
    );
  } else if (g.stage === 'removing') {
    body = g.isLead ? <GuesserRemove g={g} players={players} seq={view.seq} send={send} paused={paused} /> : g.isGuesser ? <Waiting title="Watch the big screen" /> : (
      <div className={`${s.statusCard} ${g.myStatus === 'caught' ? s.statusCaught : ''}`}>
        <Fish color={g.myStatus === 'caught' ? (g.role === 'kipper' ? FISHY.blue : FISHY.red) : FISHY.teal} width={150} />
        <h2>{g.myStatus === 'caught' ? (g.role === 'kipper' ? 'Caught! The Kipper' : 'Caught!') : 'Still swimming'}</h2>
        <p>{g.myStatus === 'caught' ? 'You’re out of this round.' : 'Stay calm — the Guesser is still fishing.'}</p>
      </div>
    );
  } else if (g.stage === 'picking') {
    body = g.isGuesser ? <TiePick g={g} engine={engine} players={players} seq={view.seq} send={send} paused={paused} /> : <Waiting title="The tied Guessers are picking" sub="Who do they think the Kipper is?" />;
  } else if (g.stage === 'result') {
    body = <RoundResult g={g} me={me} players={players} canNext={engine.canNext} seq={view.seq} onNext={() => send(GAME_EVENTS.next)} onScoreCheck={(open) => send(GAME_EVENTS.gameAction, { action: { type: 'scoreCheck', open } })} />;
  } else if (g.stage === 'scoreboard') {
    body = (
      <>
        <div className={s.waitBox}>
          <p className={s.label}>Your score</p>
          <b className={s.bigScore}>{score}</b>
          <p>{g.nextGuesser ? `Next Guesser: ${nameOf(players, g.nextGuesser)}` : 'That was the last round.'}</p>
        </div>
        {engine.canNext ? (
          <Dock>
            <button type="button" className={s.btnPrimary} onClick={() => send(GAME_EVENTS.next)}>
              Continue ▶
            </button>
          </Dock>
        ) : (
          <p className={`${s.phoneSub} ${s.center}`}>Standings · the next round starts by itself</p>
        )}
      </>
    );
  } else if (g.stage === 'tiebreakResult') {
    const kipper = g.fish.find((f) => f.role === 'kipper')?.id;
    body = (
      <>
        <Waiting title={`${nameOf(players, kipper)} was the Kipper`} sub={g.isGuesser ? (g.myPick === kipper ? 'You found the Kipper!' : 'Not this time…') : 'Picks are on the big screen.'} />
        {engine.canNext ? (
          <Dock>
            <button type="button" className={s.btnPrimary} onClick={() => send(GAME_EVENTS.next)}>
              Next ▶
            </button>
          </Dock>
        ) : null}
      </>
    );
  }

  const showTimer = !finished && (g.stage === 'thinking' || g.stage === 'writing');
  return (
    <div className={s.phone}>
      <PauseBanner view={view} receivedAt={receivedAt} onResume={() => emit(GAME_EVENTS.resume, {})} />
      {g.settings.practice && !finished ? (
        <p className={s.practiceBadge} data-practice="on">
          Practice · 3 test questions
        </p>
      ) : null}
      {showTimer ? (
        <div className={s.phoneHead}>
          <span className={s.label}>{g.stage === 'writing' ? 'Personal question' : 'Thinking'}</span>
          <TimerChip timer={view.timer} receivedAt={receivedAt} />
        </div>
      ) : null}
      <div key={`${g.stage}:${g.round}`} className="bb-phone-enter" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {body}
      </div>
      {view.overlay.kind === 'countdown' ? <Countdown endsAt={view.overlay.endsAt} serverNow={view.overlay.serverNow} receivedAt={receivedAt} size="phone" /> : null}
    </div>
  );
}

function Intro({ g, players, canNext, seq, onBegin }: { g: FishyPlayerView; players: PublicPlayer[]; canNext: boolean; seq: number; onBegin: () => void }) {
  const { busy, mark } = useOnce(seq);
  return (
    <>
      <Waiting title={canNext ? 'You’re the first Guesser' : 'Get ready'} sub={canNext ? 'Read the rules on the big screen, then tap Begin.' : `${nameOf(players, g.order[0])} guesses first. Everyone guesses once.`} />
      {canNext ? (
        <Dock>
          <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), onBegin())}>
            Begin ▶
          </button>
        </Dock>
      ) : null}
    </>
  );
}

/** Guesser · choosing: N private questions (no timer) or Personal. Never the answers. */
function GuesserPick({ g, seq, send, paused }: { g: FishyPlayerView; seq: number; send: Send; paused: boolean }) {
  const [sel, setSel] = useState<string | null>(null);
  const [tr, setTr] = useState(false);
  const { busy, mark } = useOnce(seq);
  const hasAr = g.options.some((o) => o.textAr);
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>You’re the Guesser</h1>
        <p className={s.phoneSub}>Pick the question for this round</p>
      </div>
      {hasAr ? (
        <button type="button" className={s.translate} onClick={() => setTr((v) => !v)} aria-pressed={tr}>
          {tr ? 'English' : 'عربي'}
        </button>
      ) : null}
      {g.options.map((o) => (
        <button key={o.drawId} type="button" className={`${s.optionCard} ${sel === o.drawId ? s.optionOn : ''}`} aria-pressed={sel === o.drawId} onClick={() => setSel(o.drawId)}>
          <span className={s.qtagSmall}>Question</span>
          <span dir={tr && o.textAr ? 'rtl' : o.dir}>{tr && o.textAr ? o.textAr : o.text}</span>
        </button>
      ))}
      {!g.options.length ? <p className={s.notice}>No questions you haven’t seen are left — ask a Personal one.</p> : null}
      <button type="button" className={`${s.optionCard} ${s.personalCard} ${sel === 'personal' ? s.optionOn : ''}`} aria-pressed={sel === 'personal'} onClick={() => setSel('personal')}>
        <b>Personal</b>
        <span>A random player writes a question about one of us — with the real answer.</span>
      </button>
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={!sel || busy || paused} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: sel === 'personal' ? { type: 'personal' } : { type: 'pick', drawId: sel } }))}>
          {paused ? 'After resume' : 'Ask this one ▶'}
        </button>
      </Dock>
    </>
  );
}

/** The randomly picked writer: question + real answer (no player chips — the writer knows who it is about). */
function PersonalWrite({ engine, seq, send, paused, canAdd }: { engine: PlayerEngine; seq: number; send: Send; paused: boolean; canAdd: boolean }) {
  const draft = (engine.yourDraft ?? engine.yourSubmission) as { question?: string; answer?: string } | undefined;
  const [question, setQuestion] = useState(draft?.question ?? '');
  const [answerText, setAnswer] = useState(draft?.answer ?? '');
  const { busy, mark } = useOnce(seq);
  const sendBtn = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = (q: string, a: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => send(GAME_EVENTS.draft, { payload: { question: q, answer: a } }), 500);
  };
  if (engine.submitted) {
    return (
      <>
        <Waiting title="Sent ✓" sub="Your question goes on the big screen in a moment. You may still end up a Red Herring!" />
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
      <h1 className={s.phoneTitle}>Write a personal question</h1>
      <p className={s.phoneSub}>Everyone sees you’re writing. You may still end up a Red Herring — then you’ll have to lie!</p>
      <label className={s.fieldLabel}>
        Question
        <textarea className={s.input} dir="auto" maxLength={200} value={question} placeholder="Ask about someone here…" onChange={(e) => (setQuestion(e.target.value), save(e.target.value, answerText))} />
      </label>
      <label className={`${s.fieldLabel} ${s.answerField}`}>
        The real answer
        <input className={s.input} dir="auto" maxLength={120} value={answerText} placeholder="Only the fish will see this" onChange={(e) => (setAnswer(e.target.value), save(question, e.target.value))} onKeyDown={(e) => goKey(e, sendBtn)} />
      </label>
      {canAdd ? (
        <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
          +30s
        </button>
      ) : null}
      <Dock>
        <button ref={sendBtn} type="button" className={s.btnPrimary} disabled={busy || paused || question.trim().length < 3 || !answerText.trim()} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { question: question.trim(), answer: answerText.trim() } }))}>
          {paused ? 'Send after resume' : 'Send ▶'}
        </button>
      </Dock>
    </>
  );
}

/** A fish's secret role card while thinking: Kipper (blue) or Red Herring (red), both with the real answer. */
function RoleCard({ g, qText, qDir, answer, translate, canAdd, send }: { g: FishyPlayerView; qText: string; qDir: 'ltr' | 'rtl'; answer: string | null; translate: ReactNode; canAdd: boolean; send: Send }) {
  const kipper = g.role === 'kipper';
  return (
    <>
      <p className={`${s.roleLine} ${kipper ? s.blueText : s.redText}`}>
        <i className={kipper ? s.dotBlue : s.dotRed} /> {kipper ? 'True Blue Kipper' : 'Red Herring'}
      </p>
      <div className={s.roleFish}>
        <Fish color={kipper ? FISHY.blue : FISHY.red} width={kipper ? 190 : 150} />
      </div>
      {g.question ? <QuestionCard text={qText} dir={qDir} size="phone" /> : null}
      {translate}
      <div className={`${s.answerBox} ${kipper ? '' : s.answerBoxQuiet}`}>
        <small>{kipper ? 'The real answer · say it' : 'The real answer · don’t say it'}</small>
        <b dir="auto">{answer}</b>
      </div>
      {!kipper ? (
        <div className={s.makeItUp}>
          <b>Make it up!</b>
          <span>Invent a believable fake that beats it.</span>
        </div>
      ) : null}
      {canAdd ? (
        <button type="button" className={s.btnGhost} onClick={() => send(GAME_EVENTS.addTime)}>
          +30s
        </button>
      ) : null}
    </>
  );
}

function RoleMini({ g, answer, translate }: { g: FishyPlayerView; answer: string | null; translate: ReactNode }) {
  const kipper = g.role === 'kipper';
  return (
    <>
      <div className={`${s.answerBox} ${kipper ? '' : s.answerBoxQuiet}`}>
        <small>{kipper ? 'You’re the Kipper · the real answer' : 'Red Herring · the real answer (don’t say it)'}</small>
        <b dir="auto">{answer}</b>
      </div>
      {translate}
    </>
  );
}

function FishGrid({ g, players, selected, onPick, disabledIds }: { g: FishyPlayerView; players: PublicPlayer[]; selected: string | null; onPick: (id: string) => void; disabledIds: string[] }) {
  return (
    <div className={s.fishGrid}>
      {g.fish.map((f) => {
        const p = players.find((x) => x.id === f.id);
        if (!p) return null;
        const caught = f.removed;
        return (
          <button key={f.id} type="button" className={`${s.fishCell} ${caught ? s.fishCaught : ''} ${selected === f.id ? s.fishSelected : ''}`} disabled={caught || disabledIds.includes(f.id)} aria-pressed={selected === f.id} onClick={() => onPick(f.id)}>
            <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={54} outline={3} />
            <b>{p.name}</b>
            {caught ? <span className={s.caughtTag}>{f.role === 'kipper' ? 'Kipper' : 'caught · +1'}</span> : null}
            {!caught && f.spoken && g.stage === 'answers' ? <span className={s.doneTag}>answered</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function GuesserTalk({ g, players, seq, send }: { g: FishyPlayerView; players: PublicPlayer[]; seq: number; send: Send }) {
  const { busy, mark } = useOnce(seq);
  const all = g.fish.every((f) => f.spoken);
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>{all ? 'Everyone has answered' : 'Who talks next?'}</h1>
        <p className={s.phoneSub}>{g.speaker ? `${nameOf(players, g.speaker)} is talking · ` : ''}{g.fish.filter((f) => f.spoken).length} of {g.fish.length} answered</p>
      </div>
      <FishGrid g={g} players={players} selected={g.speaker} disabledIds={g.fish.filter((f) => f.spoken).map((f) => f.id)} onPick={(id) => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'speak', player: id } }))} />
      {all ? (
        <Dock>
          <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'startRemoving' } }))}>
            {g.tiebreak ? 'Pick the Kipper ▶' : 'Start removing fish ▶'}
          </button>
        </Dock>
      ) : null}
    </>
  );
}

function GuesserRemove({ g, players, seq, send, paused }: { g: FishyPlayerView; players: PublicPlayer[]; seq: number; send: Send; paused: boolean }) {
  const [sel, setSel] = useState<string | null>(null);
  const { busy, mark } = useOnce(seq);
  const caught = g.fish.filter((f) => f.removed).length;
  const valid = sel && g.fish.some((f) => f.id === sel && !f.removed) ? sel : null;
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>Remove a fish</h1>
        <p className={s.phoneSub}>
          {caught} herring{caught === 1 ? '' : 's'} caught · {g.runningPoints ?? 0} point{g.runningPoints === 1 ? '' : 's'} so far
        </p>
      </div>
      <FishGrid g={g} players={players} selected={valid} disabledIds={[]} onPick={setSel} />
      {valid ? <p className={`${s.phoneSub} ${s.center}`}>Selected: <b>{nameOf(players, valid)}</b> — are you sure?</p> : null}
      <Dock>
        <button type="button" className={s.btnWhite} disabled={busy || paused} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'stop' } }))}>
          Stop &amp; bank
          <small>keep {g.runningPoints ?? 0}</small>
        </button>
        <button type="button" className={s.btnRed} disabled={!valid || busy || paused} onClick={() => (mark(), setSel(null), send(GAME_EVENTS.gameAction, { action: { type: 'remove', player: valid } }))}>
          {valid ? `Remove ${nameOf(players, valid)}` : 'Pick a fish'}
        </button>
      </Dock>
    </>
  );
}

function TiePick({ g, engine, players, seq, send, paused }: { g: FishyPlayerView; engine: PlayerEngine; players: PublicPlayer[]; seq: number; send: Send; paused: boolean }) {
  const mine = (engine.yourSubmission ?? engine.yourDraft) as { kipper?: string } | undefined;
  const [sel, setSel] = useState<string | null>(mine?.kipper ?? null);
  const { busy, mark } = useOnce(seq);
  if (engine.submitted) return <Waiting title="Locked in ✓" sub={`You picked ${nameOf(players, mine?.kipper)}. Picks are revealed together.`} />;
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>Who is the Kipper?</h1>
        <p className={s.phoneSub}>Your pick stays secret until every tied Guesser has locked in.</p>
      </div>
      <FishGrid g={g} players={players} selected={sel} disabledIds={[]} onPick={(id) => (setSel(id), send(GAME_EVENTS.draft, { payload: { kipper: id } }))} />
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={!sel || busy || paused} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { kipper: sel } }))}>
          {paused ? 'After resume' : 'Lock in ▶'}
        </button>
      </Dock>
    </>
  );
}

function RoundResult({ g, me, players, canNext, seq, onNext, onScoreCheck }: { g: FishyPlayerView; me: string; players: PublicPlayer[]; canNext: boolean; seq: number; onNext: () => void; onScoreCheck: (open: boolean) => void }) {
  const { busy, mark } = useOnce(seq);
  const pts = g.roundPoints?.[me] ?? 0;
  const kipper = g.fish.find((f) => f.role === 'kipper');
  return (
    <>
      <h1 className={s.phoneBig}>{pts > 0 ? `+${pts}` : '0'}</h1>
      <p className={`${s.phoneSub} ${s.center}`}>
        {g.isGuesser
          ? g.outcome === 'kipperCaught'
            ? 'You hit the Kipper — no points this round.'
            : g.outcome === 'allHerrings'
              ? 'Every herring caught — bonus point!'
              : 'Stopped & banked.'
          : g.role === 'kipper'
            ? kipper?.removed
              ? 'Caught — +1 for every fish still standing.'
              : 'Never caught — no points this time.'
            : g.myStatus === 'caught'
              ? 'Caught — no points this round.'
              : 'Still standing — +1 for every fish removed.'}
      </p>
      <div className={s.answerBox}>
        <small>The truth</small>
        <b dir="auto">{g.answer}</b>
      </div>
      <p className={`${s.phoneSub} ${s.center}`}>The Kipper was {nameOf(players, kipper?.id)}</p>
      {canNext ? (
        <Dock>
          <ScoreCheckButton can={!!g.canScoreCheck} open={!!g.scoreCheckOpen} onToggle={onScoreCheck} className={s.btnWhite} disabled={busy} />
          <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), onNext())}>
            {g.nextGuesser ? 'Next round ▶' : 'Next ▶'}
          </button>
        </Dock>
      ) : null}
    </>
  );
}

function PhoneEnd({ g, players, me, score, finished, stickerUrl, emit, seq }: { g: FishyPlayerView; players: PublicPlayer[]; me: string; score: number; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null; emit: Emit; seq: number }) {
  const { busy, mark } = useOnce(seq);
  const won = finished.winners.includes(me) && !finished.cancelled;
  const mine = players.find((p) => p.id === me);
  const sticker = photoSrc(stickerUrl);
  // own best rounds: every round with points, best first (never truncated)
  const best = [...g.myRounds].filter((r) => r.points > 0).sort((a, b) => b.points - a.points || a.round - b.round);
  const roleName = { guesser: 'Guesser', kipper: 'Kipper', herring: 'Red Herring' } as const;
  return (
    <>
      {mine ? (
        <span className={s.myAvatar}>
          <Avatar name={mine.name} color={mine.color} photoUrl={mine.photoUrl} size={118} outline={4} />
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
          {won && sticker ? <img className={s.mySticker} src={sticker} alt="Sounds Fishy sticker" /> : null}
        </span>
      ) : null}
      {won ? <p className={s.gold}>You won</p> : null}
      <h1 className={s.phoneBig} style={{ fontSize: won ? 34 : 26 }}>
        {finished.cancelled ? 'Game cancelled' : won ? 'The biggest catch' : `${finished.winners.map((id) => nameOf(players, id)).join(' & ') || 'Nobody'} won`}
      </h1>
      <p className={`${s.phoneSub} ${s.center}`}>{won ? `${score} coins · the Sounds Fishy sticker is yours` : `You finished with ${score} coin${score === 1 ? '' : 's'}`}</p>
      <p className={s.label}>Your best rounds</p>
      {best.length ? (
        <div className={s.list}>
          {best.map((r) => (
            <div key={r.id} className={s.roundRow}>
              <b>+{r.points}</b>
              <span>
                Round {r.round} · {roleName[r.role]}
                {r.role === 'guesser' ? (r.outcome === 'allHerrings' ? ' · every herring caught' : ' · stopped & banked') : r.role === 'kipper' ? ' · caught late' : ' · never caught'}
                <small dir="auto">{r.question.text}</small>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className={s.empty}>No big catches this time</p>
      )}
      <Dock>
        <button type="button" className={s.btnPrimary} disabled={busy} onClick={() => (mark(), emit(GAME_EVENTS.backToMenu, {}))}>
          Back to menu
        </button>
      </Dock>
    </>
  );
}

/** Phone · Sounds Fishy setup: packs (English / Arabic / Armenian), timers (shared control), options. Others wait. */
export function FishySetupPhone({ setup, isOwner, ownerName, canStartNow, players, emit }: { setup: HerdSetupView; isOwner: boolean; ownerName: string; canStartNow: boolean; players: PublicPlayer[]; emit: Emit }) {
  const st = setup.settings as Record<string, unknown>;
  const [starting, setStarting] = useState(false);
  const sent = useRef<Record<string, { v: unknown } | undefined>>({});
  if (!isOwner) {
    return (
      <div className={s.phone}>
        <Waiting title={`${ownerName} is setting up Sounds Fishy…`} sub="Look at the big screen. Your phone switches when the game starts.">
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
  const stepInt = (key: string, delta: number, min: number, max: number) => {
    const n = Number(current(key)) + delta;
    if (n >= min && n <= max) set(key, n);
  };
  const chosen = new Set((setup.packs ?? []).map((p) => p.pack));
  const togglePack = (id: string) => {
    // build on the last tap still on its way to the server (two quick taps must not undo each other)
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
  return (
    <div className={s.phone}>
      <div className={s.setupHead}>
        <button type="button" className={s.btnWhite} style={{ flex: 'none', width: 46, padding: 0 }} aria-label="Back to the menu" onClick={() => emit(LOBBY_EVENTS.backFromSetup, {})}>
          ‹
        </button>
        <h1 className={s.phoneTitle}>Sounds Fishy</h1>
      </div>
      <div className={s.panel}>
        <p className={s.label}>Question packs</p>
        {setup.packOptions.map((p) => (
          <label key={p.id} className={s.packRow}>
            <span className={`${s.check1} ${chosen.has(p.id) ? s.check1On : ''}`} aria-hidden="true">
              ✓
            </span>
            <input type="checkbox" className="bb-sr-only" checked={chosen.has(p.id)} onChange={() => togglePack(p.id)} />
            <span style={{ flex: 1 }}>{p.name.replace(/^Sounds Fishy - /, '')}</span>
            <span className={s.phoneSub}>{p.cards}</span>
          </label>
        ))}
      </div>
      <div className={s.panel}>
        <p className={s.label}>Rules</p>
        <TimerSetting label="Thinking time" value={st.thinkSeconds} min={5} max={60} step={5} fallback={15} latest={() => current('thinkSeconds')} onSet={(v) => set('thinkSeconds', v)} theme={theme} />
        <TimerSetting label="Personal writing time" value={st.writeSeconds} min={10} max={120} step={10} fallback={30} latest={() => current('writeSeconds')} onSet={(v) => set('writeSeconds', v)} theme={theme} />
        <div className={s.settingRow}>
          <span>Question options</span>
          <span className={s.stepper}>
            <button type="button" className={s.stepBtn} aria-label="Less Question options" onClick={() => stepInt('options', -1, 1, 4)}>
              −
            </button>
            <b style={{ minWidth: 40, textAlign: 'center' }}>{String(st.options)}</b>
            <button type="button" className={s.stepBtn} aria-label="More Question options" onClick={() => stepInt('options', 1, 1, 4)}>
              +
            </button>
          </span>
        </div>
        <div className={s.settingRow}>
          <span>Show example</span>
          <button type="button" role="switch" aria-checked={!!st.showExample} aria-label="Show example" className={`${s.sw} ${st.showExample ? s.swOn : ''}`} onClick={() => set('showExample', !st.showExample)} />
        </div>
        {setup.isTest ? (
          <div className={s.settingRow}>
            <span>
              Practice mode
              <small className={s.practiceHint}>Test night only · the same 3 practice questions for every Guesser — no real questions used</small>
            </span>
            <button type="button" role="switch" aria-checked={!!st.practice} aria-label="Practice mode" className={`${s.sw} ${st.practice ? s.swOn : ''}`} onClick={() => set('practice', !st.practice)} />
          </div>
        ) : null}
        <div className={s.settingRow}>
          <span>Allow edits after submit</span>
          <button type="button" role="switch" aria-checked={!!setup.allowEdits} aria-label="Allow edits after submit" className={`${s.sw} ${setup.allowEdits ? s.swOn : ''}`} onClick={() => set('allowEdits', !setup.allowEdits)} />
        </div>
        <ChoiceSetting
          label="Game length"
          value={st.lengthMode === 'target' ? 'target' : (st.rotations ?? 1)}
          options={[[1, 'Everyone guesses once'], [2, 'Everyone guesses twice'], ['target', 'Play to a target score']]}
          onSet={(v) => {
            if (v === 'target') set('lengthMode', 'target');
            else {
              if (st.lengthMode === 'target') set('lengthMode', 'rotations');
              set('rotations', Number(v));
            }
          }}
          hint={st.lengthMode === 'target' ? 'Checked only when everyone has guessed the same number of times · highest wins' : undefined}
        />
        {st.lengthMode === 'target' ? (
          <div className={s.settingRow}>
            <span>Target score</span>
            <span className={s.stepper}>
              <button type="button" className={s.stepBtn} aria-label="Lower target score" onClick={() => stepInt('targetScore', -1, 6, 20)}>
                −
              </button>
              <b style={{ minWidth: 40, textAlign: 'center' }}>{String(st.targetScore ?? 10)}</b>
              <button type="button" className={s.stepBtn} aria-label="Raise target score" onClick={() => stepInt('targetScore', 1, 6, 20)}>
                +
              </button>
            </span>
          </div>
        ) : null}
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
