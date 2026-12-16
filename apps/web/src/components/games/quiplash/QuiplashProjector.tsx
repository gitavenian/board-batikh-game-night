'use client';

import type { PublicPlayer, TimerView } from '@board-batikh/shared';
import { useContext, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Balanced } from '@/components/game/Balanced';
import { RecapPager } from '@/components/game/RecapPager';
import { useTimerLeft } from '@/components/game/Timer';
import { formatClock } from '@/components/game/useServerClock';
import { Avatar } from '@/components/shell/Avatar';
import { StageScaleContext } from '@/components/shell/StageOverlay';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { QUIP } from './QuipArt';
import type { QuipAnswerView, QuipProjectorView } from './types';
import s from './quiplash.module.css';
import { WinnerRow, sharedHeadline, useFitHeadline } from '@/components/game/WinnerRow';

type Engine = { submitted: string[]; editing: string[]; finished: { winners: string[]; cancelled: boolean } | null };
const byId = (players: PublicPlayer[]) => new Map(players.map((p) => [p.id, p]));
const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * Answer / prompt text size from its length (QL-UI-04): both answers of a matchup get the SAME box height, so the
 * podiums stay level whatever the text length; long text gets a smaller (still readable) size instead.
 */
const answerSize = (text: string) => (text.length <= 28 ? 40 : text.length <= 48 ? 34 : text.length <= 66 ? 29 : 25);
const promptSize = (text: string) => (text.length <= 60 ? 50 : text.length <= 100 ? 42 : 36);

function TimerPill({ timer, receivedAt }: { timer: TimerView; receivedAt: number }) {
  const { ms, paused } = useTimerLeft(timer, receivedAt);
  if (timer.kind === 'none') return null;
  const warn = ms !== null && ms <= 5_000 && !paused;
  return (
    <div className={`${s.timerPill} ${warn ? s.timerWarn : ''}`} role="timer">
      ⏱ {ms === null ? 'No limit' : formatClock(ms)}
    </div>
  );
}

/** Prompt card + (optional) timer right under it, a visible 32 px apart (QL-UI-06/07): never touching. */
function PromptHead({ text, dir, timer, receivedAt, tag }: { text: string; dir: 'ltr' | 'rtl'; timer?: TimerView | null; receivedAt: number; tag?: ReactNode }) {
  return (
    <div className={s.head}>
      {tag ? <p className={s.roundTag}>{tag}</p> : null}
      <div className={s.promptCard} dir={dir} style={{ fontSize: promptSize(text) }}>
        {text}
      </div>
      {timer && timer.kind !== 'none' ? (
        <div className={s.timerRow}>
          <TimerPill timer={timer} receivedAt={receivedAt} />
        </div>
      ) : null}
    </div>
  );
}

/** ✓ avatars of who has submitted (public — never what they wrote or voted). */
function Checks({ players, ids, done }: { players: PublicPlayer[]; ids: string[]; done: string[] }) {
  const map = byId(players);
  return (
    <div className={s.checks}>
      {ids.map((id) => {
        const p = map.get(id);
        if (!p) return null;
        const ok = done.includes(id);
        return (
          <span key={id} className={`${s.checkItem} ${ok ? '' : s.checkWait}`}>
            <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={78} outline={4} muted={!ok} />
            {ok ? <i className={s.checkBadge}>✓</i> : null}
            <span>{p.name}</span>
          </span>
        );
      })}
    </div>
  );
}

function Dots({ players, ids, size = 46, fly = false }: { players: PublicPlayer[]; ids: string[]; size?: number; fly?: boolean }) {
  const map = byId(players);
  return (
    <span className={s.dots}>
      {ids.map((id, i) => {
        const p = map.get(id);
        return p ? (
          <span key={`${id}:${i}`} className={fly ? s.voter : undefined} style={fly ? ({ animationDelay: `${200 + i * 140}ms`, ['--fx' as string]: `${(i % 2 ? 1 : -1) * 60}px` } as CSSProperties) : undefined} title={p.name}>
            <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={size} outline={3} />
          </span>
        ) : null;
      })}
    </span>
  );
}

function Pill({ player, extra }: { player: PublicPlayer | undefined; extra?: string }) {
  if (!player) return null;
  return (
    <span className={s.pill}>
      <Avatar name={player.name} color={player.color} photoUrl={player.photoUrl} size={40} outline={2} />
      {player.name}
      {extra ? ` ${extra}` : ''}
    </span>
  );
}

function Logo({ size = 150, text = 'QUIPLASH' }: { size?: number; text?: string }) {
  return (
    <h1 className={s.logo} style={{ fontSize: size }}>
      {text}
    </h1>
  );
}

/**
 * Quiplash · projector (boards screens/quip/Quip-*). Receives only the projector view: no prompt or Safety Quip
 * while writing, anonymous answers while voting (authors, voters, % and points only at the reveal). Progression
 * after a reveal is automatic (server timers) — no Next buttons. Every screen is ONE centred column (`.stack`),
 * vertically balanced by <Balanced> (owner 2026-12-13); footer hints are anchored at the bottom.
 */
export function QuiplashProjector({ view, players, engine, timer, receivedAt, stickerUrl }: { view: QuipProjectorView; players: PublicPlayer[]; engine: Engine; timer: TimerView; receivedAt: number; stickerUrl: string | null }) {
  const map = byId(players);
  let body: ReactNode = null;
  if (engine.finished) body = <Winner view={view} players={players} finished={engine.finished} stickerUrl={stickerUrl} />;
  else if (view.stage === 'intro') body = <Intro view={view} />;
  else if (view.stage === 'writing' || view.stage === 'finalWrite' || view.stage === 'tbWrite') {
    const final = view.stage === 'finalWrite';
    const tb = view.stage === 'tbWrite';
    const writers = tb ? view.tied : view.players;
    body = view.exhausted ? (
      <div className={s.stack}>
        <p className={s.writeBig}>Finding prompts…</p>
        <p className={s.writeSub}>The host decides on the laptop.</p>
      </div>
    ) : (
      <div className={s.stack}>
        {final && view.final ? (
          <PromptHead text={view.final.prompt.text} dir={view.final.prompt.dir} timer={timer} receivedAt={receivedAt} tag="Final round" />
        ) : (
          <>
            <p className={s.writeBig}>{tb ? 'Tiebreaker!' : `Round ${view.round}`}</p>
            <div className={s.timerRow}>
              <TimerPill timer={timer} receivedAt={receivedAt} />
            </div>
          </>
        )}
        <p className={s.writeSub}>
          {final
            ? 'Everyone answers the same prompt on their phone'
            : tb
              ? `Only ${writers.map((id) => map.get(id)?.name ?? 'Someone').join(' & ')} write · ${view.tiebreak?.big ? 'then everyone votes for 2 answers' : 'then everyone else votes'}`
              : `Answer your 2 prompts on your phone${view.round > 1 ? ` · points ×${view.round}` : ''}`}
        </p>
        <Checks players={players} ids={writers} done={engine.submitted} />
      </div>
    );
  } else if ((view.stage === 'vote' || view.stage === 'reveal') && view.matchup) {
    body = <Matchup view={view} players={players} engine={engine} timer={timer} receivedAt={receivedAt} />;
  } else if (view.stage === 'scoreboard') body = <Scoreboard view={view} players={players} />;
  else if (view.stage === 'finalVote' && view.final) {
    const n = view.final.answers.length;
    body = (
      <>
        <div className={s.stack}>
          <PromptHead text={view.final.prompt.text} dir={view.final.prompt.dir} timer={timer} receivedAt={receivedAt} />
          <div className={`${s.finalGrid} ${n > 6 ? s.finalGridDense : ''}`}>
            {view.final.answers.map((a, i) => (
              <div key={a.id} className={s.finalItem} style={{ animationDelay: `${i * 60}ms` }} dir={a.dir}>
                <span className={s.num}>{a.n}</span>
                <span className={s.finalText}>{a.text}</span>
              </div>
            ))}
          </div>
        </div>
        <p className={s.hint}>
          {view.settings.finalVotes} votes each on your phone · stack them · not your own · {engine.submitted.length}/{view.players.length} locked in
        </p>
      </>
    );
  } else if (view.stage === 'finalReveal' && view.final) body = <FinalResults answers={view.final.answers} players={players} />;
  else if ((view.stage === 'tbVote' || view.stage === 'tbReveal') && view.tiebreak) {
    const tb = view.tiebreak;
    const reveal = view.stage === 'tbReveal';
    const counts = (a: QuipAnswerView) => a.voters?.length ?? 0;
    const sorted = reveal ? [...tb.answers].sort((a, b) => counts(a) - counts(b)) : tb.answers;
    body = (
      <>
        <div className={s.stack}>
          <PromptHead text={tb.prompt.text} dir={tb.prompt.dir} timer={reveal ? null : timer} receivedAt={receivedAt} tag="Tiebreaker" />
          {reveal ? (
            <div className={s.results}>
              {sorted.map((a, i) => (
                <div key={a.id} className={`${s.resultRow} ${tb.winners?.includes(a.author ?? '') ? s.resultTop : ''}`} style={{ animationDelay: `${i * 700}ms` }}>
                  <span className={s.resultText} dir={a.dir}>
                    {a.text}
                  </span>
                  <Dots players={players} ids={a.voters ?? []} size={40} />
                  <Pill player={map.get(a.author ?? '')} extra={`· ${counts(a)}`} />
                </div>
              ))}
            </div>
          ) : (
            <div className={s.finalGrid}>
              {tb.answers.map((a, i) => (
                <div key={a.id} className={s.finalItem} dir={a.dir}>
                  <span className={s.num}>{i + 1}</span>
                  <span className={s.finalText}>{a.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <p className={`${s.hint} ${reveal ? s.lateHint : ''}`} style={reveal ? { animationDelay: `${sorted.length * 700 + 300}ms` } : undefined}>
          {reveal
            ? tb.winners && tb.winners.length
              ? `${tb.winners.map((id) => map.get(id)?.name ?? 'Someone').join(' & ')} ${tb.winners.length > 1 ? 'share the win' : 'wins the tiebreaker'}!`
              : ''
            : tb.big
              ? 'Everyone votes for 2 different answers · never your own'
              : 'Everyone who isn’t tied: 1 vote on your phone'}
        </p>
      </>
    );
  }
  const key = `${view.stage}:${view.round}:${view.matchupNo ?? ''}:${engine.finished ? 'end' : ''}`;
  return (
    <div className={s.root}>
      <Balanced className={s.layer} key={key}>
        {body}
      </Balanced>
    </div>
  );
}

function Intro({ view }: { view: QuipProjectorView }) {
  const ex = view.settings.showExample;
  const COLORS = [QUIP.yellow, QUIP.cyan, QUIP.pink, QUIP.yellow];
  const rules = [
    <>Answer 2 prompts on your phone.</>,
    <>Two players get the same prompt — face off!</>,
    <>Everyone else votes. Points by % of votes{view.rounds > 1 ? ' — ×2 in round 2' : ''}.</>,
    <>
      {view.settings.bonus ? (
        <>
          Get every vote = <span className={s.hl}>QUIPLASH!</span> bonus.{' '}
        </>
      ) : null}
      Final round: {view.settings.finalVotes} vote{view.settings.finalVotes === 1 ? '' : 's'} each.
    </>,
  ];
  return (
    <>
      <div className={s.stack}>
        <Logo size={170} />
        <div className={s.introCols}>
          <ol className={s.rules}>
            {rules.map((r, i) => (
              <li key={i}>
                <span className={s.ruleNum} style={{ background: COLORS[i] }}>
                  {i + 1}
                </span>
                <span>{r}</span>
              </li>
            ))}
          </ol>
          {ex ? (
            <div className={s.example}>
              <span className={s.exampleTag}>EXAMPLE</span>
              <div className={s.exPrompt}>A terrible name for a reindeer: ______</div>
              <div className={s.exRow}>
                <span className={s.exA}>Sir Sheds-a-Lot</span>
                <span className={s.exVs}>VS</span>
                <span className={s.exB}>Dave</span>
              </div>
              <span className={s.exNote}>Funniest answer gets the votes</span>
            </div>
          ) : null}
        </div>
      </div>
      <p className={s.hint}>Any phone: Begin ▶</p>
    </>
  );
}

function Matchup({ view, players, engine, timer, receivedAt }: { view: QuipProjectorView; players: PublicPlayer[]; engine: Engine; timer: TimerView; receivedAt: number }) {
  const m = view.matchup!;
  const map = byId(players);
  const reveal = view.stage === 'reveal';
  const [a, b] = m.answers;
  const top = Math.max(...m.answers.map((x) => x.voters?.length ?? 0));
  const side = (ans: QuipAnswerView | undefined, cls: string, letter: string) =>
    ans ? (
      <div className={`${s.side} ${cls}`}>
        <div className={s.voterRow}>{reveal ? <Dots players={players} ids={ans.voters ?? []} size={54} fly /> : null}</div>
        <div className={`${s.answer} ${reveal && top > 0 && (ans.voters?.length ?? 0) === top ? s.answerWin : ''}`} dir={ans.dir} style={{ fontSize: answerSize(ans.text) }}>
          “{ans.text}”
        </div>
        <div className={`${s.podium} ${reveal ? s.podiumReveal : ''}`}>
          {reveal ? null : <span className={s.letter}>{letter}</span>}
          <span className={s.podiumBulbs} aria-hidden="true">
            {Array.from({ length: 9 }, (_, i) => (
              <i key={i} style={{ animationDelay: `${(i % 3) * 0.2}s` }} />
            ))}
          </span>
          {reveal ? (
            <>
              <span className={s.pct}>{ans.pct ?? 0}%</span>
              <span className={s.authorTag}>
                <Avatar name={map.get(ans.author ?? '')?.name ?? '?'} color={map.get(ans.author ?? '')?.color ?? '#888'} photoUrl={map.get(ans.author ?? '')?.photoUrl} size={44} outline={2} />
                {map.get(ans.author ?? '')?.name ?? 'Someone'}
              </span>
            </>
          ) : null}
        </div>
      </div>
    ) : null;
  const voters = view.players.filter((p) => !m.answers.some((x) => x.author === p));
  const winner = m.quiplash ? map.get(m.quiplash) : undefined;
  const wAns = m.answers.find((x) => x.author === m.quiplash);
  return (
    <>
      <div className={s.stack}>
        <PromptHead text={m.prompt.text} dir={m.prompt.dir} timer={reveal ? null : timer} receivedAt={receivedAt} tag={`Round ${view.round} · matchup ${view.matchupNo} of ${view.matchupCount}`} />
        <div className={s.duel}>
          {side(a, s.sideA!, 'A')}
          <div className={s.vs}>VS</div>
          {side(b, s.sideB!, 'B')}
        </div>
        {reveal ? (
          <div className={s.pointsLine}>
            {m.answers.map((x, i) => (
              <span key={x.id} className={i ? s.ptsB : s.ptsA}>
                {map.get(x.author ?? '')?.name ?? 'Someone'} +{fmt(x.points ?? 0)}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      {reveal ? null : (
        <p className={s.hint}>
          Vote on your phone · answers are anonymous · {engine.submitted.length}/{voters.length} voted
        </p>
      )}
      {reveal && winner && wAns ? <QuiplashTakeover winner={winner} text={wAns.text} dir={wAns.dir} points={wAns.points ?? 0} bonus={view.settings.bonus ? 250 * view.round : 0} /> : null}
    </>
  );
}

/**
 * QUIPLASH! (QL-UI-03): takes over the ENTIRE window — the background and the spinning rays fill every edge (no
 * strips of the old stage at the sides of a wider screen); the announcement sits on an identically scaled 1920×1080
 * stage, centred. Reduced motion: no spin / slam (CSS).
 */
function QuiplashTakeover({ winner, text, dir, points, bonus }: { winner: PublicPlayer; text: string; dir: 'ltr' | 'rtl'; points: number; bonus: number }) {
  const scale = useContext(StageScaleContext);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={s.qlash} role="status" data-anchor="">
      <div className={s.qlashRays} aria-hidden="true" />
      <div className={s.qlashStage} style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <div className={s.qlashWord}>
          <Logo size={250} text="QUIPLASH!" />
        </div>
        <div className={s.qlashWho}>
          <Avatar name={winner.name} color={winner.color} photoUrl={winner.photoUrl} size={150} outline={6} />
          <div>
            <h2>{winner.name} got every vote!</h2>
            <p>
              +{fmt(points - bonus)}
              {bonus ? ` · +${fmt(bonus)} bonus` : ''}
            </p>
          </div>
        </div>
        <div className={s.qlashLine} dir={dir}>
          “{text}”
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Scoreboard({ view, players }: { view: QuipProjectorView; players: PublicPlayer[] }) {
  const map = byId(players);
  const scores = view.scores;
  const start = view.roundStart ?? {};
  const order = [...view.players].sort((x, y) => (scores[y] ?? 0) - (scores[x] ?? 0));
  const max = Math.max(1, ...order.map((id) => scores[id] ?? 0));
  const ranks: number[] = [];
  order.forEach((id, i) => ranks.push(i > 0 && (scores[id] ?? 0) === (scores[order[i - 1]!] ?? 0) ? ranks[i - 1]! : (ranks[i - 1] ?? 0) + 1));
  const dense = order.length > 7;
  return (
    <div className={s.stack}>
      <h1 className={s.bigTitle}>{view.round >= view.rounds ? 'Before the final round' : `After round ${view.round}`}</h1>
      <div className={s.board} style={dense ? { gap: 6 } : undefined}>
        {order.map((id, i) => {
          const p = map.get(id);
          const now = scores[id] ?? 0;
          const from = start[id] ?? 0;
          const rank = ranks[i]!;
          return (
            <div key={id} className={`${s.boardRow} ${rank === 1 ? s.boardRowTop : ''}`} style={{ animationDelay: `${i * 80}ms`, ...(dense ? { height: 58 } : {}) }}>
              <span className={rank <= 3 ? s[`rank${rank}`] : undefined}>{rank}</span>
              {p ? <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={dense ? 46 : 54} outline={3} /> : <span />}
              <span>{p?.name ?? 'Someone'}</span>
              <span className={s.bar} style={{ ['--from' as string]: `${Math.max(0, (from / max) * 100)}%`, ['--to' as string]: `${Math.max(2, (now / max) * 100)}%` } as CSSProperties}>
                <i />
              </span>
              <span className={s.boardScore}>
                {fmt(now)}
                {now - from ? <span className={s.gain}>+{fmt(now - from)}</span> : null}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Final round results — revealed from fewest to most votes (rows appear bottom-up, the top one glows). */
function FinalResults({ answers, players }: { answers: QuipAnswerView[]; players: PublicPlayer[] }) {
  const map = byId(players);
  const top = Math.max(0, ...answers.map((a) => a.votes ?? 0));
  const n = answers.length;
  return (
    <div className={s.stack}>
      <h1 className={s.bigTitle}>Final round results</h1>
      <div className={`${s.results} ${n > 6 ? s.compact : ''}`}>
        {answers.map((a, i) => (
          <div key={a.id} className={`${s.resultRow} ${top > 0 && a.votes === top ? s.resultTop : ''}`} style={{ animationDelay: `${i * 900}ms` }}>
            <span className={s.num}>{n - i}</span>
            <span className={s.resultText} dir={a.dir}>
              {a.text}
            </span>
            <Dots players={players} ids={a.voters ?? []} size={n > 6 ? 30 : 40} />
            <Pill player={map.get(a.author ?? '')} extra={`+${fmt(a.points ?? 0)}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Winner (QL-UI-08): avatar + sticker, heading, score · QUIPLASH count, best line, rankings — one balanced column. */
function Winner({ view, players, finished, stickerUrl }: { view: QuipProjectorView; players: PublicPlayer[]; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null }) {
  const map = byId(players);
  const scores = view.finalScores ?? {};
  const w = finished.winners.map((id) => map.get(id)).filter(Boolean) as PublicPlayer[];
  // SYS-UI-04: shared winners' names wrap and fit the stage (a single winner keeps the original size)
  const nameRef = useFitHeadline<HTMLHeadingElement>(w.length > 1, w.map((p) => p.id).join(','), 320);
  const sticker = photoSrc(stickerUrl);
  const order = [...view.players].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  const best = w[0] ? view.bestLines[w[0].id] : null;
  const ql = w.reduce((n, p) => n + (view.quiplashes[p.id] ?? 0), 0);
  return (
    <>
      <div className={s.stack}>
        {finished.cancelled || !w.length ? (
          <h1 className={s.bigTitle}>{finished.cancelled ? 'Game cancelled' : 'Game over'}</h1>
        ) : (
          <div className={s.winner}>
            <WinnerRow
              winners={w}
              sizes={[210, 210, 160, 116]}
              className={s.winnerAvatars}
              itemClassName={s.winnerWrap}
              itemStyle={(i) => ({ animationDelay: `${i * 200}ms` })}
              stickerClassName={s.winnerSticker}
              sticker={sticker}
              stickerAlt="Quiplash sticker"
              renderAvatar={(p, size) => <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={size} outline={size > 140 ? 8 : 5} />}
            />
            <h1 ref={nameRef} className={s.winnerName} style={w.length > 1 ? sharedHeadline : undefined}>
              {w.map((p) => p.name).join(' & ')} {w.length > 1 ? 'win' : 'wins'}!
            </h1>
            <p className={s.winnerSub}>
              {fmt(scores[w[0]!.id] ?? 0)} points · {ql} QUIPLASH{ql === 1 ? '' : 'ES'}
            </p>
            {best ? (
              <div className={s.bestLine}>
                <small dir={best.promptDir}>{best.prompt}</small>
                <span dir={best.dir}>“{best.text}”</span>
              </div>
            ) : null}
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
                <span key={id} className={s.stripItem}>
                  <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={56} outline={3} />
                  <b>{fmt(scores[id] ?? 0)}</b>
                </span>
              ) : null;
            })
          }
        />
      </div>
      <p className={s.hint}>Any phone: Back to menu</p>
    </>
  );
}

/** Projector · Quiplash setup: logo + "{name} is setting up…" | settings list (both columns balanced together). */
export function QuiplashSetupProjector({ setup, players }: { setup: HerdSetupView; players: PublicPlayer[] }) {
  const st = setup.settings as Record<string, unknown>;
  const owner = byId(players).get(setup.owner);
  const chosen = new Map((setup.packs ?? []).map((p) => [p.pack, p as { pack: string; tones?: string[] }]));
  const packNames = setup.packOptions
    .filter((p) => chosen.has(p.id))
    .map((p) => {
      const tones = chosen.get(p.id)?.tones;
      return p.name.replace(/^Quiplash - /, '') + (tones && tones.length < 4 ? ` (${tones.join(', ')})` : '');
    });
  const sec = (v: unknown) => (v === 'noLimit' ? 'No limit' : `${v}s`);
  const rows: [string, string, string[]][] = [
    ['Packs', packNames.join(' · ') || 'None', ['packs']],
    ['Rounds (+ final)', String(st.rounds), ['rounds']],
    ['Prompts per player', '2 (always)', []],
    ['Writing time', sec(st.writeSeconds), ['writeSeconds']],
    ['Voting time', sec(st.voteSeconds), ['voteSeconds']],
    ['Final round votes', players.length === 4 ? '2 (4 players)' : String(st.finalVotes), ['finalVotes']],
    ['Results on screen', `${st.resultSeconds}s`, ['resultSeconds']],
    ['QUIPLASH! bonus', st.bonus ? 'On' : 'Off', ['bonus']],
    ['Show example', st.showExample ? 'On' : 'Off', ['showExample']],
    ['Edit after submit', setup.allowEdits ? 'On' : 'Off', ['allowEdits']],
  ];
  return (
    <div className={s.root}>
      <Balanced className={s.layer}>
        <div className={s.setupCols}>
          <div className={s.setupLeft}>
            <Logo size={130} />
            <p style={{ margin: 0, fontSize: 32 }}>{players.length} players · write · vote · laugh</p>
            {players.length < 4 ? <p className={s.needMore}>Quiplash needs at least 4 players</p> : null}
            <div className={s.setupWho}>
              {owner ? <Avatar name={owner.name} color={owner.color} photoUrl={owner.photoUrl} size={110} outline={5} /> : null}
              <span>{owner?.name ?? 'Someone'} is setting up…</span>
            </div>
          </div>
          <div className={s.setupRows}>
            {rows.map(([label, value, keys]) => {
              const on = !!setup.justChanged && keys.includes(setup.justChanged);
              return (
                <div key={label} className={`${s.setRow} ${on ? s.setRowOn : ''}`}>
                  {on ? <em className={s.changed}>Just changed</em> : null}
                  <span>{label}</span>
                  <b>{value}</b>
                </div>
              );
            })}
          </div>
        </div>
      </Balanced>
    </div>
  );
}
