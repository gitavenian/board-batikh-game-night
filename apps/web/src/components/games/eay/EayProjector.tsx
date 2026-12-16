'use client';

import type { PublicPlayer, TimerView } from '@board-batikh/shared';
import type { CSSProperties, ReactNode } from 'react';
import { RecapPager } from '@/components/game/RecapPager';
import { useTimerLeft } from '@/components/game/Timer';
import { formatClock } from '@/components/game/useServerClock';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { EAY, Icon, IndexCard, Polaroid, Stamp } from './EayArt';
import type { EayAnswerView, EayProjectorView, StatementView } from './types';
import { Balanced } from '@/components/game/Balanced';
import { scoreboardLabel } from '@/components/game/ChoiceSetting';
import { ScoreCheckPanel } from '@/components/game/ScoreCheck';
import s from './eay.module.css';
import { WinnerRow, sharedHeadline, useFitHeadline } from '@/components/game/WinnerRow';

type Engine = { submitted: string[]; editing: string[]; finished: { winners: string[]; cancelled: boolean } | null };
const byId = (players: PublicPlayer[]) => new Map(players.map((p) => [p.id, p]));
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');
const PINS = [EAY.red, '#2e6db4', '#1f8a4c', '#e0a21b'];

function TimerPill({ timer, receivedAt }: { timer: TimerView; receivedAt: number }) {
  const { ms, paused } = useTimerLeft(timer, receivedAt);
  if (timer.kind === 'none') return null;
  const warn = ms !== null && ms <= 10_000 && !paused;
  return (
    <div className={`${s.timer} ${warn ? s.timerWarn : ''}`} role="timer">
      <Icon name="clock" size={34} />
      {ms === null ? 'No limit' : formatClock(ms)}
    </div>
  );
}

/** ✓ avatars of who has submitted (public — never what they wrote). */
function Checks({ players, ids, done, label }: { players: PublicPlayer[]; ids: string[]; done: string[]; label?: string }) {
  const map = byId(players);
  return (
    <div className={s.checks}>
      {label ? <p className={s.checksLabel}>{label}</p> : null}
      <div className={s.checkRow}>
        {ids.map((id) => {
          const p = map.get(id);
          if (!p) return null;
          const ok = done.includes(id);
          return (
            <span key={id} className={s.checkItem}>
              <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={58} outline={3} muted={!ok} />
              {ok ? (
                <i className={s.checkBadge}>
                  <Icon name="check" size={18} />
                </i>
              ) : null}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function Dots({ players, ids, size = 34 }: { players: PublicPlayer[]; ids: string[]; size?: number }) {
  const map = byId(players);
  return (
    <span className={s.dots}>
      {ids.map((id, i) => {
        const p = map.get(id);
        return p ? (
          <span key={id} className={s.dot} style={{ animationDelay: `${i * 100}ms` }} title={p.name}>
            <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={size} outline={2} />
          </span>
        ) : null;
      })}
    </span>
  );
}

function Tag({ player, extra }: { player: PublicPlayer | undefined; extra?: string }) {
  if (!player) return null;
  return (
    <span className={s.tag}>
      <Avatar name={player.name} color={player.color} photoUrl={player.photoUrl} size={30} outline={2} />
      <span className={s.tagName}>{player.name}</span>
      {extra ? <b>{extra}</b> : null}
    </span>
  );
}

/** Answer grid: up to 9 numbered index cards (3 × 3), scaled down for long lists. */
function AnswerGrid({ answers, players, reveal, points }: { answers: EayAnswerView[]; players: PublicPlayer[]; reveal: boolean; points: Record<string, number> }) {
  const map = byId(players);
  const n = answers.length;
  const cols = n <= 4 ? 2 : 3;
  const fakes = answers.filter((a) => !a.truth);
  return (
    <div className={s.grid} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, '--qfs': n > 6 ? '27px' : '31px' } as CSSProperties}>
      {answers.map((a, i) => {
        const order = reveal ? (a.truth ? fakes.length : fakes.indexOf(a)) : i;
        const fooled = a.voters?.length ?? 0;
        return (
          <div key={a.id} className={`${s.gridCell} ${reveal && a.truth ? s.truthCell : ''}`} style={{ animationDelay: `${i * 100}ms`, '--stampDelay': `${400 + order * 900}ms` } as CSSProperties}>
            <IndexCard num={reveal ? undefined : `#${i + 1}`} pin={PINS[i % PINS.length]} tilt={((i * 37) % 5) - 2} dir={a.dir}>
              {a.text}
            </IndexCard>
            {reveal ? (
              <>
                <span className={s.cellVoters}>
                  <Dots players={players} ids={a.voters ?? []} size={34} />
                </span>
                <span className={s.cellFoot}>
                  <Tag player={map.get(a.author ?? '')} extra={!a.truth && fooled ? ` +${fooled}` : undefined} />
                </span>
                <Stamp kind={a.truth ? 'truth' : 'lie'} className={s.cellStamp} />
              </>
            ) : null}
          </div>
        );
      })}
      {reveal ? <span className="bb-sr-only">{Object.keys(points).length} players scored</span> : null}
    </div>
  );
}

function QuestionStrip({ text, dir, subject }: { text: string; dir: 'ltr' | 'rtl'; subject: PublicPlayer | undefined }) {
  return (
    <div className={s.qStrip}>
      <IndexCard pin={EAY.red} className={s.qStripCard} dir={dir}>
        <span className={s.qStripText}>{text}</span>
      </IndexCard>
      <Polaroid player={subject} size={112} tilt={4} className={s.qStripPol} />
    </div>
  );
}

function StatementCards({ statements, players, reveal }: { statements: StatementView[]; players: PublicPlayer[]; reveal: boolean }) {
  return (
    <div className={s.statements}>
      {statements.map((x, i) => (
        <div key={x.id} className={`${s.statement} ${reveal && x.lie ? s.statementLie : ''}`} style={{ '--stampDelay': `${300 + i * 600}ms`, animationDelay: `${i * 100}ms` } as CSSProperties}>
          <IndexCard pin={PINS[i % PINS.length]} dir={x.dir}>
            {x.text}
          </IndexCard>
          {reveal ? (
            <>
              <Stamp kind={x.lie ? 'lie' : 'true'} className={s.statementStamp} />
              <span className={s.statementVoters}>
                <Dots players={players} ids={x.voters ?? []} size={36} />
              </span>
            </>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function Sticky({ color, children, tilt = 0 }: { color: 'green' | 'yellow' | 'pink'; children: ReactNode; tilt?: number }) {
  return (
    <div className={`${s.sticky} ${s[`sticky_${color}`]}`} style={{ transform: `rotate(${tilt}deg)` }}>
      {children}
    </div>
  );
}

export function EayProjector({ view, players, engine, timer, receivedAt, stickerUrl }: { view: EayProjectorView; players: PublicPlayer[]; engine: Engine; timer: TimerView; receivedAt: number; stickerUrl: string | null }) {
  const map = byId(players);
  const subject = map.get(view.subject ?? '');
  const subjectName = subject?.name ?? 'The subject';
  let body: ReactNode = null;
  const fin = view.finale;
  const tb = view.tiebreak;

  if (engine.finished) body = <Winner view={view} players={players} finished={engine.finished} stickerUrl={stickerUrl} />;
  else if (view.stage === 'intro') body = <Intro view={view} players={players} />;
  else if (view.stage === 'writing') {
    body = view.exhausted ? (
      <div className={s.folderCenter}>
        <div className={s.folder}>
          <span className={s.folderTab}>Case file</span>
          <h2 className={s.folderTitle}>Looking for a question about {subjectName}…</h2>
        </div>
      </div>
    ) : view.question ? (
      <>
        <TimerPill timer={timer} receivedAt={receivedAt} />
        <div className={s.evidence}>
          <span className={s.folderTab}>Evidence</span>
          <p className={s.typed}>
            Question {view.round} of {view.rounds} · subject: {subjectName}
          </p>
          <h1 className={s.bigQuestion} dir={view.question.dir}>
            {view.question.text}
          </h1>
          <Polaroid player={subject} size={170} tilt={4} className={s.evidencePol} />
        </div>
        <div className={s.bottomBlock}>
          <p className={s.marker}>{subjectName} writes the truth · everyone else writes a fake</p>
          <Checks players={players} ids={view.players} done={engine.submitted} />
        </div>
      </>
    ) : null;
  } else if ((view.stage === 'voting' || view.stage === 'reveal') && view.question) {
    const reveal = view.stage === 'reveal';
    const pts = view.roundPoints ?? {};
    const guessers = view.players.filter((p) => p !== view.subject);
    const finders = Object.keys(pts).filter((p) => p !== view.subject && view.answers.some((a) => a.truth && a.voters?.includes(p)));
    const fakers = view.answers.filter((a) => !a.truth && (a.voters?.length ?? 0) > 0);
    body = (
      <>
        {!reveal ? <TimerPill timer={timer} receivedAt={receivedAt} /> : null}
        <QuestionStrip text={view.question.text} dir={view.question.dir} subject={subject} />
        <div className={`${s.answersArea} ${reveal ? s.answersReveal : ''}`}>
          <AnswerGrid answers={view.answers} players={players} reveal={reveal} points={pts} />
          {reveal ? (
            <div className={s.stickies} style={{ animationDelay: `${600 + view.answers.length * 900}ms` }}>
              <Sticky color="green" tilt={-1}>
                {finders.length ? `${finders.map((p) => nameOf(players, p)).join(', ')}: +2 each` : 'Nobody found the truth'}
              </Sticky>
              <Sticky color="yellow" tilt={1}>
                {subjectName} (subject): +{pts[view.subject ?? ''] ?? 0}
              </Sticky>
              {fakers.length ? (
                <Sticky color="pink" tilt={-1}>
                  {fakers.map((a) => `${nameOf(players, a.author)} +${a.voters?.length ?? 0}`).join(' · ')}
                </Sticky>
              ) : null}
            </div>
          ) : null}
        </div>
        {reveal ? (
          <p className={s.hint}>{subjectName} taps Next ▶</p>
        ) : (
          <div className={s.bottomBlock}>
            <Checks players={players} ids={guessers} done={engine.submitted} label="Which one is real? Vote on your phone" />
          </div>
        )}
      </>
    );
  } else if (view.stage === 'scoreboard') {
    body = <Rankings view={view} players={players} />;
  } else if (view.stage === 'finaleWrite') {
    body = (
      <>
        <TimerPill timer={timer} receivedAt={receivedAt} />
        <div className={s.folderCenter}>
          <div className={s.folder}>
            <span className={s.folderTab}>Finale</span>
            <h1 className={s.folderTitle}>Two Truths One Lie</h1>
            <p className={s.typed}>Everyone writes 2 truths + 1 lie about themselves and marks the lie.</p>
            <p className={s.typedSmall}>{view.settings.finaleStyle === 'presenting' ? 'Then each of you presents your three out loud.' : 'Then everyone votes on each set — on your phone.'}</p>
          </div>
        </div>
        <div className={s.bottomBlock}>
          <Checks players={players} ids={view.players} done={engine.submitted} />
        </div>
      </>
    );
  } else if (fin && (view.stage === 'finalePresent' || view.stage === 'finaleVote')) {
    const author = map.get(fin.author ?? '');
    const showStatements = !!fin.statements;
    body = (
      <>
        <TimerPill timer={timer} receivedAt={receivedAt} />
        <p className={s.setCount}>
          Set {fin.setIndex + 1} of {fin.sets}
        </p>
        {showStatements ? (
          <div className={s.presentLayout}>
            <div className={s.presentLeft}>
              <Polaroid player={author} size={230} tilt={-3} />
              <p className={s.marker}>{view.stage === 'finalePresent' ? `${author?.name ?? 'Someone'} is presenting` : `Which one is ${author?.name ?? 'their'} lie?`}</p>
            </div>
            <StatementCards statements={fin.statements!} players={players} reveal={false} />
          </div>
        ) : (
          <div className={s.voteA}>
            <Polaroid player={author} size={300} tilt={-2} />
            <h1 className={s.voteATitle}>{author?.name ?? 'Someone'}’s statements</h1>
            <p className={s.voteASub}>
              <Icon name="phone" size={40} /> Vote on your phone — which one is the lie?
            </p>
          </div>
        )}
        <div className={s.bottomBlock}>
          {view.stage === 'finalePresent' ? <p className={s.marker}>Ask questions out loud · {author?.name ?? 'the presenter'} taps Done when finished</p> : <Checks players={players} ids={view.players.filter((p) => p !== fin.author)} done={engine.submitted} />}
        </div>
      </>
    );
  } else if (fin && view.stage === 'finaleReveal') {
    const author = map.get(fin.author ?? '');
    const pts = fin.points ?? {};
    body = fin.statements ? (
      <>
        <p className={s.setCount}>
          {fin.deferred ? 'Reveal' : 'Set'} {fin.setIndex + 1} of {fin.sets}
        </p>
        <div className={s.presentLayout}>
          <div className={s.presentLeft}>
            <Polaroid player={author} size={230} tilt={-3} />
            <Sticky color="yellow" tilt={1}>
              {author?.name ?? 'Someone'}: +{pts[fin.author ?? ''] ?? 0} (fooled {pts[fin.author ?? ''] ?? 0})
            </Sticky>
          </div>
          <StatementCards statements={fin.statements} players={players} reveal />
        </div>
        <p className={s.hint}>{author?.name ?? 'The author'} taps Next ▶</p>
      </>
    ) : (
      <div className={s.folderCenter}>
        <div className={s.folder}>
          <span className={s.folderTab}>Finale</span>
          <h1 className={s.folderTitle}>Time for the reveal</h1>
          <p className={s.typed}>Any phone: Next ▶</p>
        </div>
      </div>
    );
  } else if (fin && view.stage === 'discussion' && fin.discussion) {
    const d = fin.discussion;
    const author = map.get(d.author);
    body = (
      <>
        <p className={s.setCount}>
          Discussion · {d.page + 1} of {d.pages}
        </p>
        <div className={s.presentLayout}>
          <div className={s.presentLeft}>
            <Polaroid player={author} size={230} tilt={-3} />
            <p className={s.marker}>{author?.name ?? 'Someone'}’s file</p>
          </div>
          <StatementCards statements={d.statements} players={players} reveal />
        </div>
        <p className={s.hint}>Any phone: ◀ ▶ to browse · Finish when you’re done</p>
      </>
    );
  } else if (tb) {
    body = <Tiebreak view={view} players={players} engine={engine} timer={timer} receivedAt={receivedAt} />;
  }

  return (
    <div className={s.root}>
      <Balanced className={s.layer} key={`${view.stage}:${view.round}:${view.finale?.setIndex ?? ''}:${view.tiebreak?.teller ?? ''}:${engine.finished ? 'end' : ''}`}>
        {body}
      </Balanced>
      {view.scoreCheck && !engine.finished ? <ScoreCheckPanel players={players} standings={view.scoreCheck} /> : null}
    </div>
  );
}

function Intro({ view, players }: { view: EayProjectorView; players: PublicPlayer[] }) {
  const map = byId(players);
  const first = map.get(view.order[0] ?? '');
  return (
    <>
      <div className={`${s.caseFile} ${view.settings.showExample ? '' : s.caseFileWide}`}>
        <span className={s.folderTab}>Confidential</span>
        <p className={s.typed}>Case file · how it works</p>
        <h1 className={s.caseTitle}>Enough About You</h1>
        <ol className={s.rules}>
          <li>
            A question about one player — the <b>subject</b>.
          </li>
          <li>
            The subject writes the <b>truth</b>. Everyone else writes a <b>fake</b>.
          </li>
          <li>
            Find the real answer: <b>+2</b>. Fool someone: <b>+1</b> each.
          </li>
          <li>
            Subject: <b>+1</b> for everyone who finds the truth.
          </li>
          <li>
            Everyone is the subject once, then the <b>Two Truths One Lie</b> finale.
          </li>
        </ol>
      </div>
      {view.settings.showExample ? (
        <div className={s.example}>
          <span className={s.exampleTag}>Example round</span>
          <div className={s.exampleCards}>
            <IndexCard pin={EAY.red} tilt={-1}>
              <span className={s.exampleQ}>Question</span>
              What’s the subject’s secret talent?
            </IndexCard>
            <div className={s.exampleRight}>
              <div className={s.exampleCell}>
                <IndexCard pin={EAY.red} tilt={1}>
                  Whistling with a straw.
                </IndexCard>
                <Stamp kind="lie" className={s.cellStampStatic} />
              </div>
              <div className={s.exampleCell}>
                <IndexCard pin={EAY.red} tilt={-1}>
                  Reading upside down.
                </IndexCard>
                <Stamp kind="truth" className={s.cellStampStatic} />
              </div>
            </div>
          </div>
          <p className={s.typedSmall}>Fakes get stamped LIE with their writer · the truth gets stamped last.</p>
        </div>
      ) : null}
      <div className={s.orderRow}>
        <span className={s.marker}>Subject order →</span>
        {view.order.map((id, i) => (
          <Polaroid key={id} player={map.get(id)} size={view.order.length > 7 ? 84 : 100} tilt={((i * 37) % 7) - 3} pin={PINS[i % PINS.length]} />
        ))}
      </div>
      <p className={s.hint}>{first?.name ?? 'The first subject'} taps Begin ▶</p>
    </>
  );
}

/** "Suspect rankings": polaroids in two rows (5 + 4), top 3 with red numbered badges (dense ranks). */
function Rankings({ view, players }: { view: EayProjectorView; players: PublicPlayer[] }) {
  const map = byId(players);
  const scores = view.scores ?? {};
  const order = [...view.players].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  const levels = [...new Set(order.map((id) => scores[id] ?? 0))];
  const rows = order.length > 5 ? [order.slice(0, Math.ceil(order.length / 2)), order.slice(Math.ceil(order.length / 2))] : [order];
  const subjectName = nameOf(players, view.subject);
  return (
    <>
      <h1 className={s.boardTitle}>Suspect rankings</h1>
      <div className={s.rankRows}>
        {rows.map((row, r) => (
          <div key={r} className={s.rankRow}>
            {row.map((id, i) => {
              const v = scores[id] ?? 0;
              const rank = levels.indexOf(v) + 1;
              return (
                <Polaroid key={id} player={map.get(id)} size={order.length > 6 ? 132 : 150} tilt={((i + r) % 2 ? 2 : -2)} pin={PINS[(i + r) % PINS.length]}>
                  {rank <= 3 ? <b className={s.rankBadge}>{rank}</b> : null}
                  <b className={s.rankPts}>{v} {v === 1 ? 'pt' : 'pts'}</b>
                </Polaroid>
              );
            })}
          </div>
        ))}
      </div>
      <div className={s.nextNote}>
        <Sticky color="yellow" tilt={2}>
          {view.nextSubject ? `Next subject: ${nameOf(players, view.nextSubject)}` : 'Next: the Two Truths One Lie finale'}
        </Sticky>
      </div>
      <p className={s.hint}>{subjectName} taps Next ▶</p>
    </>
  );
}

function Tiebreak({ view, players, engine, timer, receivedAt }: { view: EayProjectorView; players: PublicPlayer[]; engine: Engine; timer: TimerView; receivedAt: number }) {
  const map = byId(players);
  const tb = view.tiebreak!;
  const title = <h1 className={s.boardTitle}>TIE! Would I Lie to You?</h1>;
  if (view.stage === 'tbWrite') {
    return (
      <>
        {title}
        <p className={s.typedCenter}>The tied players each write one true story and one lie on a topic. The game picks one — only they know which.</p>
        <div className={s.tiedRow}>
          {tb.tied.map((id, i) => (
            <Polaroid key={id} player={map.get(id)} size={190} tilt={i % 2 ? 3 : -3} pin={PINS[i % PINS.length]}>
              {engine.submitted.includes(id) ? (
                <i className={s.polCheck}>
                  <Icon name="check" size={26} />
                </i>
              ) : null}
            </Polaroid>
          ))}
        </div>
      </>
    );
  }
  if (view.stage === 'tbStory') {
    const teller = map.get(tb.teller ?? '');
    const topic = tb.topics?.[tb.teller ?? ''];
    return (
      <>
        {title}
        <div className={s.presentLayout}>
          <div className={s.presentLeft}>
            <Polaroid player={teller} size={260} tilt={-3} />
            <p className={s.marker}>
              <Icon name="mic" size={30} /> Telling now
            </p>
          </div>
          <div className={s.folder}>
            <span className={s.folderTab}>Testimony</span>
            <p className={s.typed}>Topic</p>
            <h2 className={s.folderTitle} dir={topic?.dir ?? 'auto'}>
              {topic?.text ?? '…'}
            </h2>
            <p className={s.typedSmall}>Ask questions out loud · {teller?.name ?? 'the teller'} taps Done</p>
          </div>
        </div>
      </>
    );
  }
  if (view.stage === 'tbVote') {
    const voters = view.players.filter((p) => !tb.tied.includes(p));
    return (
      <>
        {title}
        <TimerPill timer={timer} receivedAt={receivedAt} />
        <div className={s.tiedRow}>
          {tb.tied.map((id, i) => (
            <div key={id} className={s.tiedCol}>
              <Polaroid player={map.get(id)} size={170} tilt={i % 2 ? 3 : -3} pin={PINS[i % PINS.length]} />
              <IndexCard pin={EAY.red} dir={tb.topics?.[id]?.dir}>
                {tb.topics?.[id]?.text ?? ''}
              </IndexCard>
            </div>
          ))}
        </div>
        <div className={s.bottomBlock}>
          <Checks players={players} ids={voters} done={engine.submitted} label="True or lie? Vote on your phone" />
        </div>
      </>
    );
  }
  const rv = tb.reveal;
  return (
    <>
      {title}
      <div className={s.tiedRow}>
        {(rv?.stories ?? []).map((st, i) => (
          <div key={st.player} className={s.tiedCol} style={{ '--stampDelay': `${400 + i * 700}ms` } as CSSProperties}>
            <Polaroid player={map.get(st.player)} size={180} tilt={i % 2 ? 3 : -3} pin={PINS[i % PINS.length]} className={rv?.winners.includes(st.player) ? s.polWinner : ''}>
              <Stamp kind={st.isTrue ? 'true' : 'lie'} className={s.polStamp} />
            </Polaroid>
            <IndexCard pin={EAY.red}>{st.text}</IndexCard>
            <b className={s.fooledLine}>Fooled {st.count}</b>
            <Dots players={players} ids={st.fooled} size={32} />
          </div>
        ))}
      </div>
      <p className={s.tieLine}>{(rv?.winners ?? []).map((w) => nameOf(players, w)).join(' & ')} {(rv?.winners.length ?? 0) > 1 ? 'win the tie!' : 'wins the tie!'}</p>
      <p className={s.hint}>{nameOf(players, tb.tied[0])} taps Next ▶</p>
    </>
  );
}

function Winner({ view, players, finished, stickerUrl }: { view: EayProjectorView; players: PublicPlayer[]; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null }) {
  const map = byId(players);
  const scores = view.finalScores ?? {};
  const w = finished.winners.map((id) => map.get(id)).filter(Boolean) as PublicPlayer[];
  // SYS-UI-04: shared winners' names wrap and fit the stage (a single winner keeps the original size)
  const nameRef = useFitHeadline<HTMLHeadingElement>(w.length > 1, w.map((p) => p.id).join(','), 220);
  const sticker = photoSrc(stickerUrl);
  const order = [...view.players].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  return (
    <>
      {finished.cancelled || !w.length ? (
        <h1 className={s.boardTitle} style={{ top: 360 }}>
          {finished.cancelled ? 'Game cancelled' : 'Game over'}
        </h1>
      ) : (
        <div className={s.winnerGroup}>
          {/* single winner: the sticker sits beside the polaroid (2026-12-15); shared: every polaroid gets its own,
              on its top corner so captions stay readable (SYS-UI-04, 2026-12-16) */}
          <WinnerRow
            winners={w}
            sizes={[260, 240, 190, 140]}
            stickerAt="top"
            className={s.winnerPols}
            itemClassName={s.winnerPolWrap}
            stickerClassName={s.winnerSticker}
            sticker={sticker}
            stickerAlt="Enough About You sticker"
            renderAvatar={(p, size, i) => (
              <Polaroid player={p} size={size} tilt={i % 2 ? 3 : -3}>
                <Stamp kind="closed" className={s.closedStamp} />
              </Polaroid>
            )}
          />
          <h1 ref={nameRef} className={s.winnerName} style={w.length > 1 ? sharedHeadline : undefined}>
            {w.map((p) => p.name).join(' & ')} {w.length > 1 ? 'win' : 'wins'}!
          </h1>
          <p className={s.winnerSub}>{scores[w[0]!.id] ?? 0} points · case closed</p>
        </div>
      )}
      <RecapPager
        items={order}
        perPage={10}
        className={s.finalStrip}
        noun="Players"
        render={(page) =>
          page.map((id) => {
            const p = map.get(id);
            return p ? (
              <span key={id} className={s.finalItem}>
                <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={54} outline={3} />
                <b>{scores[id] ?? 0}</b>
              </span>
            ) : null;
          })
        }
      />
      <p className={s.hint}>Any phone: Back to menu</p>
    </>
  );
}

const STYLE_NAME = { quick: 'A · Quick', discussion: 'B · Quick + discussion', presenting: 'C · Presenting' } as const;

/** Projector · Enough About You setup: CASE FILE folder + "{name} is setting up…" polaroid; settings pinned as index cards. */
export function EaySetupProjector({ setup, players }: { setup: HerdSetupView; players: PublicPlayer[] }) {
  const st = setup.settings as Record<string, unknown>;
  const owner = byId(players).get(setup.owner);
  const chosen = new Set((setup.packs ?? []).map((p) => p.pack));
  const packNames = setup.packOptions.filter((p) => chosen.has(p.id)).map((p) => p.name.replace(/^Enough About You - /, ''));
  const sec = (v: unknown) => (v === 'noLimit' ? 'No limit' : `${v}s`);
  const style = (st.finaleStyle as keyof typeof STYLE_NAME) ?? 'quick';
  const rows: [string, string, string[]][] = [
    ['Packs', packNames.join(' · ') || 'None', ['packs']],
    ['Writing time', sec(st.writeSeconds), ['writeSeconds']],
    ['Voting time', sec(st.voteSeconds), ['voteSeconds']],
    ['Finale style', STYLE_NAME[style] ?? String(style), ['finaleStyle']],
    ['Finale writing', sec(st.finaleWriteSeconds), ['finaleWriteSeconds']],
    ['Finale vote (per set)', sec(st.finaleVoteSeconds), ['finaleVoteSeconds']],
    ...(style === 'presenting'
      ? ([
          ['Presenting time', sec(st.presentSeconds), ['presentSeconds']],
          ['Reveal', st.revealTiming === 'afterEach' ? 'after each presenter' : 'after everyone', ['revealTiming']],
        ] as [string, string, string[]][])
      : []),
    ['Tiebreak vote (per tied player)', sec(st.tiebreakVoteSeconds), ['tiebreakVoteSeconds']],
    ['Show example', st.showExample ? 'On' : 'Off', ['showExample']],
    ['Edit after submit', setup.allowEdits ? 'On' : 'Off', ['allowEdits']],
    ['Scoreboard', scoreboardLabel(st.scoreboardEvery), ['scoreboardEvery']],
  ];
  return (
    <div className={s.root}>
      <Balanced className={s.layer}>
        <div className={s.setupLeft}>
          <div className={s.folder}>
            <span className={s.folderTab}>Case file</span>
            <h1 className={s.caseTitle}>Enough About You</h1>
            <p className={s.typed}>{players.length} suspects · everyone is the subject once</p>
          </div>
          <Polaroid player={owner} size={170} tilt={-4}>
            <span className={s.setupWho}>is setting up…</span>
          </Polaroid>
        </div>
        <div className={s.setupCards}>
          {rows.map(([label, value, keys], i) => {
            const on = !!setup.justChanged && keys.includes(setup.justChanged);
            return (
              <div key={label} className={`${s.setCard} ${on ? s.setCardOn : ''}`} style={{ transform: `rotate(${((i * 37) % 5) - 2}deg)` }}>
                {on ? <em className={s.changedTag}>Just changed</em> : null}
                <span>{label}</span>
                <b>{value}</b>
              </div>
            );
          })}
        </div>
      </Balanced>
    </div>
  );
}
