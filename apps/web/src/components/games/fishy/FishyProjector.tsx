'use client';

import type { PublicPlayer, TimerView } from '@board-batikh/shared';
import type { ReactNode } from 'react';
import { RecapPager } from '@/components/game/RecapPager';
import { useTimerLeft } from '@/components/game/Timer';
import { formatClock } from '@/components/game/useServerClock';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { Bubble, Coins, Fish, FISHY, QuestionCard } from './FishyArt';
import type { FishyProjectorView, FishView } from './types';
import { Balanced } from '@/components/game/Balanced';
import { scoreboardLabel } from '@/components/game/ChoiceSetting';
import { ScoreCheckPanel } from '@/components/game/ScoreCheck';
import s from './fishy.module.css';
import { WinnerRow, sharedHeadline, useFitHeadline } from '@/components/game/WinnerRow';

const byId = (players: PublicPlayer[]) => new Map(players.map((p) => [p.id, p]));
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');

function TimerPill({ timer, receivedAt }: { timer: TimerView; receivedAt: number }) {
  const { ms, paused } = useTimerLeft(timer, receivedAt);
  if (timer.kind === 'none') return null;
  const warn = ms !== null && ms <= 10_000 && !paused;
  return (
    <div className={`${s.timer} ${warn ? s.timerWarn : ''}`} role="timer">
      <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9v4l2 2M9 2h6" />
      </svg>
      {ms === null ? 'No limit' : formatClock(ms)}
    </div>
  );
}

function GuesserTag({ players, ids, label = 'Guesser' }: { players: PublicPlayer[]; ids: string[]; label?: string }) {
  const map = byId(players);
  const first = map.get(ids[0] ?? '');
  return (
    <div className={s.guesserTag}>
      {first ? <Avatar name={first.name} color={first.color} photoUrl={first.photoUrl} size={64} outline={4} /> : null}
      <span>
        {label}: {ids.map((id) => nameOf(players, id)).join(' & ')}
      </span>
    </div>
  );
}

/** Bubbles in a gentle arc (fewer players → bigger bubbles). */
/** A caught Red Herring shows "+1" (the Guesser's point); standing fish's own points are on the point cards. */
function BubbleRow({ fish, players, speaker, reveal, top }: { fish: FishView[]; players: PublicPlayer[]; speaker: string | null; reveal: boolean; roundPoints?: Record<string, number> | null; top: number }) {
  const map = byId(players);
  const size = fish.length > 7 ? 118 : fish.length > 5 ? 132 : 150;
  return (
    <div className={s.bubbleRow} style={{ top }}>
      {fish.map((f, i) => {
        const state = f.removed || (reveal && f.role) ? 'popped' : speaker === f.id ? 'speaking' : f.spoken ? 'spoken' : 'floating';
        return (
          <div key={f.id} style={{ transform: `translateY(${Math.round(Math.sin((i / Math.max(1, fish.length - 1)) * Math.PI) * -30)}px)` }}>
            <Bubble player={map.get(f.id)} size={size} state={state} role={f.role} delay={i * 80} label={undefined} points={f.role === 'herring' && f.removed ? 1 : null} />
          </div>
        );
      })}
    </div>
  );
}

/** Round progress (owner 2026-12-13): rotation mode "Round x of y" (+ extra rotations while all tied); target mode "first to N". */
function progressLine(view: FishyProjectorView): string {
  if (view.special) return `Tiebreaker · ${view.special.length} tied players are the fish · only they can win`;
  const extra = view.extraRotations ? ` · extra rotation${view.extraRotations > 1 ? ` ${view.extraRotations}` : ''} (everyone tied)` : '';
  if (view.lengthMode === 'target') return `Round ${view.round} · first to ${view.target ?? 10} points, checked after each full rotation`;
  return `Round ${view.round} of ${view.rounds}${extra}`;
}

export function FishyProjector({ view, players, engine, timer, receivedAt, stickerUrl }: { view: FishyProjectorView; players: PublicPlayer[]; engine: { submitted: string[]; editing: string[]; finished: { winners: string[]; cancelled: boolean } | null }; timer: TimerView; receivedAt: number; stickerUrl: string | null }) {
  const map = byId(players);
  const lead = view.guessers[0] ?? '';
  const leadName = nameOf(players, lead);
  let body: ReactNode = null;

  if (engine.finished) body = <Winner view={view} players={players} finished={engine.finished} stickerUrl={stickerUrl} />;
  else if (view.stage === 'intro') body = <Intro view={view} players={players} />;
  else if (view.stage === 'choosing') {
    const g = map.get(lead);
    body = (
      <>
        <div className={s.bigFish} aria-hidden="true">
          <Fish color={FISHY.red} width={420} className={s.swim} />
          <Fish color={FISHY.blue} width={360} flip className={s.swim2} />
        </div>
        <div className={s.choosingLine}>
          {g ? <Avatar name={g.name} color={g.color} photoUrl={g.photoUrl} size={110} outline={5} /> : null}
          <span>{view.tiebreak ? 'Tie! Getting a question everyone tied hasn’t seen…' : view.special ? `Tiebreaker! ${leadName} guesses` : `${leadName} is choosing a question…`}</span>
        </div>
        <p className={s.footer}>{progressLine(view)}</p>
      </>
    );
  } else if (view.stage === 'writing') {
    const w = map.get(view.writer ?? '');
    body = (
      <>
        <TimerPill timer={timer} receivedAt={receivedAt} />
        <div className={s.writingBox}>
          {w ? <Avatar name={w.name} color={w.color} photoUrl={w.photoUrl} size={150} outline={6} /> : null}
          <h2>{w?.name ?? 'Someone'} is writing a question…</h2>
          <p>A personal question about one of us — with its real answer. {view.tiebreak ? '' : `${leadName} guesses.`}</p>
        </div>
      </>
    );
  } else if (view.question && ['thinking', 'answers', 'removing', 'picking'].includes(view.stage)) {
    const herrings = view.fish.length - 1;
    const speaking = view.speaker ? map.get(view.speaker) : undefined;
    body = (
      <>
        <GuesserTag players={players} ids={view.guessers} label={view.tiebreak ? 'Tie! Guessers' : view.special ? 'Tiebreak Guesser' : 'Guesser'} />
        {view.stage === 'thinking' ? <TimerPill timer={timer} receivedAt={receivedAt} /> : null}
        {view.stage === 'removing' && view.runningPoints !== null ? (
          <div className={s.running}>
            {leadName} this round: <span className={s.coinBig}>{view.runningPoints}</span>
          </div>
        ) : null}
        <QuestionCard text={view.question.text} dir={view.question.dir} tag={view.question.personal ? 'Personal question' : 'Question'} style={{ position: 'absolute', left: 410, right: 410, top: view.stage === 'removing' ? 150 : 190 }} />
        <BubbleRow fish={view.fish} players={players} speaker={view.speaker} reveal={false} top={view.stage === 'removing' ? 470 : 520} />
        {view.stage === 'answers' && speaking ? <div className={s.talking}>{speaking.name} is talking</div> : null}
        <p className={s.footer}>
          {view.stage === 'thinking'
            ? `Check your phone · 1 Kipper knows the truth · ${herrings} Red Herring${herrings === 1 ? '' : 's'} make it up`
            : view.stage === 'answers'
              ? `Answers out loud · ${leadName} picks who talks next · ${view.fish.filter((f) => f.spoken).length} of ${view.fish.length} heard`
              : view.stage === 'picking'
                ? `Tied Guessers: tap who you think the Kipper is · ${engine.submitted.filter((p) => view.guessers.includes(p)).length} of ${view.guessers.length} locked in`
                : `Each removed Red Herring pops +1 for ${leadName} · hit the Kipper and the round is lost · or Stop & bank`}
        </p>
      </>
    );
  } else if (view.stage === 'result' && view.question) {
    const g = view.guessers[0] ?? '';
    const kipper = view.fish.find((f) => f.role === 'kipper');
    const pts = view.roundPoints ?? {};
    const standing = view.fish.filter((f) => f.role === 'herring' && !f.removed);
    const removedCount = view.fish.filter((f) => f.removed).length;
    body = (
      <>
        <QuestionCard text={view.question.text} dir={view.question.dir} size="medium" tag={view.question.personal ? 'Personal question' : 'Question'} style={{ position: 'absolute', left: 410, right: 410, top: 60 }} />
        <div className={s.truth}>
          <b>THE TRUTH</b>
          <span dir="auto">{view.answer}</span>
        </div>
        <BubbleRow fish={view.fish} players={players} speaker={null} reveal roundPoints={pts} top={420} />
        <div className={s.pointCards}>
          <div className={`${s.pointCard} ${s.pcGuesser}`}>
            <b>
              {nameOf(players, g)} {view.outcome === 'kipperCaught' ? '0' : `+${pts[g] ?? 0}`}
            </b>{' '}
            · {view.outcome === 'kipperCaught' ? 'lost it all' : view.outcome === 'allHerrings' ? 'every herring caught (+1 bonus)' : 'stopped & banked'}
          </div>
          {kipper ? (
            <div className={`${s.pointCard} ${s.pcKipper}`}>
              <b>
                {nameOf(players, kipper.id)} {(pts[kipper.id] ?? 0) > 0 ? `+${pts[kipper.id]}` : '0'}
              </b>{' '}
              · Kipper{kipper.removed ? `: ${pts[kipper.id] ?? 0} fish still standing` : ' · never caught'}
            </div>
          ) : null}
          {standing.length ? (
            <div className={`${s.pointCard} ${s.pcHerring}`}>
              <b>
                {standing.map((f) => nameOf(players, f.id)).join(' · ')} +{removedCount} each
              </b>{' '}
              · still standing
            </div>
          ) : null}
        </div>
        {view.special ? <div className={s.nextChip}>Tiebreaker · these points decide it</div> : null}
        <p className={s.hintRight}>{leadName} taps Next ▶</p>
      </>
    );
  } else if (view.stage === 'scoreboard') {
    const scores = view.scores ?? {};
    const order = [...view.players].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
    // dense ranks (1, 2, 2, 3 — owner 2026-12-09)
    const levels = [...new Set(order.map((id) => scores[id] ?? 0))];
    body = (
      <>
        <h1 className={s.title} style={{ top: 70 }}>
          The catch so far
        </h1>
        <div className={s.nextChip}>{view.nextGuesser ? `Next Guesser: ${nameOf(players, view.nextGuesser)} · round ${view.round + 1} of ${view.rounds}` : 'That was the last round · final scores next'}</div>
        <div className={s.board}>
          {order.map((id) => {
            const p = map.get(id);
            if (!p) return null;
            const v = scores[id] ?? 0;
            const rank = levels.indexOf(v) + 1;
            return (
              <div key={id} className={s.boardRow}>
                <b className={rank <= 3 ? s.rankTop : ''}>{rank}</b>
                <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={50} outline={3} />
                <span className={s.boardName}>{p.name}</span>
                <Coins n={Math.min(v, 24)} size={32} />
                <b className={s.boardScore}>{v}</b>
              </div>
            );
          })}
        </div>
        <p className={s.hintRight}>{leadName} taps Next ▶</p>
      </>
    );
  } else if (view.stage === 'tiebreakResult' && view.question) {
    const kipper = view.fish.find((f) => f.role === 'kipper');
    const picks = view.picks ?? {};
    const right = view.guessers.filter((g) => picks[g] === kipper?.id);
    const winners = right.length === 0 || right.length === view.guessers.length ? view.guessers : right;
    body = (
      <>
        <h1 className={s.title} style={{ top: 60 }}>
          Tie! Find the Kipper
        </h1>
        <QuestionCard text={view.question.text} dir={view.question.dir} size="medium" style={{ position: 'absolute', left: 460, right: 460, top: 230 }} />
        <div className={s.picksRow}>
          {view.guessers.map((g, i) => {
            const p = map.get(g);
            const ok = picks[g] === kipper?.id;
            return p ? (
              <div key={g} className={s.pickCol} style={{ animationDelay: `${i * 120}ms` }}>
                <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={140} outline={6} />
                <b>{p.name}</b>
                <span className={s.pickChip}>
                  picked {nameOf(players, picks[g])} <i className={ok ? s.dotBlue : s.dotRed} /> {ok ? '✓' : '✕'}
                </span>
              </div>
            ) : null;
          })}
        </div>
        <p className={s.tieLine}>
          {nameOf(players, kipper?.id)} was the Kipper → {winners.map((w) => nameOf(players, w)).join(' & ')} {winners.length > 1 ? 'win!' : 'wins!'}
        </p>
        <p className={s.hintRight}>{leadName} taps Next ▶</p>
      </>
    );
  }

  return (
    <div className={s.root}>
      {view.settings.practice && !engine.finished ? (
        <p className={s.practiceTag} data-practice="on">
          PRACTICE
        </p>
      ) : null}
      {/* motion.md: hitting the blue Kipper shakes the screen for 180 ms, once as the result enters (reduced motion: none) */}
      <div className={!engine.finished && view.stage === 'result' && view.outcome === 'kipperCaught' ? s.kipperShake : s.shakeWrap} data-shake={!engine.finished && view.stage === 'result' && view.outcome === 'kipperCaught' ? 'kipper' : undefined}>
        <Balanced className={s.layer} key={`${view.stage}:${view.round}:${engine.finished ? 'end' : ''}`}>
          {body}
        </Balanced>
      </div>
      {view.scoreCheck && !engine.finished ? <ScoreCheckPanel players={players} standings={view.scoreCheck} /> : null}
    </div>
  );
}

function Intro({ view, players }: { view: FishyProjectorView; players: PublicPlayer[] }) {
  const map = byId(players);
  const first = map.get(view.order[0] ?? '');
  return (
    <>
      <h1 className={s.title} style={{ top: 70 }}>
        Sounds Fishy
      </h1>
      <ol className={`${s.rules} ${view.settings.showExample ? '' : s.rulesWide}`}>
        <li>
          <i>1</i><span>One <b>Guesser</b> asks a question with a weird true answer.</span>
        </li>
        <li>
          <i className={s.iBlue}>2</i><span>One player is the <b className={s.blueText}>True Blue Kipper</b> and says the <b className={s.blueText}>real answer</b>.</span>
        </li>
        <li>
          <i className={s.iRed}>3</i><span>Everyone else is a <b className={s.redText}>Red Herring</b>: they see the real answer too — and make up a fake.</span>
        </li>
        <li>
          <i className={s.iCoral}>4</i><span>Answers are said out loud. The Guesser removes fish one by one: +1 for every Herring.</span>
        </li>
        <li>
          <i>5</i><span>Hit the Kipper and the round is lost. <b>Stop &amp; bank</b> any time. Fish still standing score too.</span>
        </li>
      </ol>
      {view.settings.showExample ? (
        <div className={s.example}>
          <span className={s.exampleTag}>Example</span>
          <QuestionCard text="A question with a weird true answer?" size="medium" />
          <div className={s.exampleFish}>
            <div className={s.exFish}>
              <span className={s.ring} />
              <Fish color={FISHY.red} width={110} />
              <b className={s.plusOne}>+1</b>
            </div>
            <div className={s.exFish}>
              <span className={s.ring} />
              <Fish color={FISHY.red} width={110} />
              <b className={s.plusOne}>+1</b>
            </div>
            <div className={s.exFish}>
              <span className={`${s.ring} ${s.ringSolid}`} />
              <b className={s.exName}>still swimming</b>
            </div>
            <div className={s.exFish}>
              <span className={`${s.ring} ${s.ringBlue}`} />
              <Fish color={FISHY.blue} width={110} />
              <b className={s.kipperWord}>KIPPER!</b>
            </div>
          </div>
        </div>
      ) : null}
      <div className={s.orderRow}>
        <span>Guesser order:</span>
        {view.order.map((id, i) => {
          const p = map.get(id);
          return p ? (
            <span key={id} className={s.orderItem} title={p.name}>
              <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={44} outline={3} />
              {i === 0 ? <b>1st</b> : null}
            </span>
          ) : null;
        })}
      </div>
      <p className={s.footer}>{first?.name ?? 'The first Guesser'} (first Guesser) taps Begin ▶</p>
    </>
  );
}

function Winner({ view, players, finished, stickerUrl }: { view: FishyProjectorView; players: PublicPlayer[]; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null }) {
  const map = byId(players);
  const scores = view.finalScores ?? {};
  const w = finished.winners.map((id) => map.get(id)).filter(Boolean) as PublicPlayer[];
  // SYS-UI-04: shared winners' names wrap and fit the stage (a single winner keeps the original size)
  const nameRef = useFitHeadline<HTMLHeadingElement>(w.length > 1, w.map((p) => p.id).join(','), 260);
  const sticker = photoSrc(stickerUrl);
  const order = [...view.players].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  return (
    <>
      <div className={s.school} aria-hidden="true">
        {[FISHY.red, FISHY.coral, FISHY.salmon, FISHY.blue, FISHY.red, FISHY.coral].map((c, i) => (
          <Fish key={i} color={c} width={120 + (i % 3) * 30} flip={i % 2 === 1} className={s.schoolFish} style={{ left: `${8 + i * 15}%`, top: `${(i % 3) * 30}px`, animationDelay: `${i * 0.4}s` }} />
        ))}
      </div>
      {finished.cancelled || !w.length ? (
        <h1 className={s.title} style={{ top: 300 }}>
          {finished.cancelled ? 'Game cancelled' : 'Game over'}
        </h1>
      ) : (
        <div className={s.winnerGroup}>
          <WinnerRow
            winners={w}
            sizes={[220, 220, 170, 120]}
            className={s.winnerAvatars}
            itemClassName={s.winnerAvatar}
            stickerClassName={s.winnerSticker}
            sticker={sticker}
            stickerAlt="Sounds Fishy sticker"
            renderAvatar={(p, size) => <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={size} outline={size > 160 ? 8 : 5} />}
          />
          <h1 ref={nameRef} className={s.winnerName} style={w.length > 1 ? sharedHeadline : undefined}>
            {w.map((p) => p.name).join(' & ')} {w.length > 1 ? 'win' : 'wins'}!
          </h1>
          <p className={s.winnerSub}>{scores[w[0]!.id] ?? 0} coins · the biggest catch</p>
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
                <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={50} outline={3} />
                <b>{scores[id] ?? 0}</b>
              </span>
            ) : null;
          })
        }
      />
      {/* anchored (2026-12-15): <Balanced> moved this footer with the composition, down to 20 px from the TV edge */}
      <p className={s.backLine} data-anchor>
        Any phone: Back to menu
      </p>
    </>
  );
}

/** Projector · Sounds Fishy setup ("{name} is setting up…" left, settings list right). */
export function FishySetupProjector({ setup, players }: { setup: HerdSetupView; players: PublicPlayer[] }) {
  const st = setup.settings as Record<string, unknown>;
  const owner = byId(players).get(setup.owner);
  const chosen = new Set((setup.packs ?? []).map((p) => p.pack));
  const packNames = setup.packOptions.filter((p) => chosen.has(p.id)).map((p) => p.name.replace(/^Sounds Fishy - /, '').replace(/ - General$/, ''));
  const sec = (v: unknown) => (v === 'noLimit' ? '∞ No limit' : `${v}s`);
  const rows: [string, string, string[]][] = [
    ['Question packs', packNames.join(' · ') || 'None', ['packs']],
    ['Thinking time', sec(st.thinkSeconds), ['thinkSeconds']],
    ['Personal writing time', sec(st.writeSeconds), ['writeSeconds']],
    ['Game length', st.lengthMode === 'target' ? `first to ${String(st.targetScore ?? 10)} points · checked after each full rotation` : Number(st.rotations ?? 1) === 2 ? `everyone guesses twice (${players.length * 2} rounds)` : `everyone guesses once (${players.length} rounds)`, ['rotations', 'lengthMode', 'targetScore']],
    ['Show example', st.showExample ? 'On' : 'Off', ['showExample']],
    ['Question options', st.practice ? `${String(st.options)} (not used in practice)` : String(st.options), ['options']],
    ...(setup.isTest ? [['Practice mode', st.practice ? 'On · the same 3 test questions every turn' : 'Off', ['practice']] as [string, string, string[]]] : []),
    ['Scoreboard', scoreboardLabel(st.scoreboardEvery), ['scoreboardEvery']],
    ['Edit after submit', setup.allowEdits ? 'On' : 'Off', ['allowEdits']],
  ];
  return (
    <div className={s.root}>
      <Balanced className={s.layer}>
        {/* SF-UI-01: two separated columns (title never under the settings card), balanced together */}
        <div className={s.setupCols}>
          <div className={s.setupLeftCol}>
            <h1 className={s.setupTitle}>Sounds Fishy</h1>
            <div className={s.setupWho}>
              {owner ? <Avatar name={owner.name} color={owner.color} photoUrl={owner.photoUrl} size={96} outline={5} /> : null}
              <span>{owner?.name ?? 'Someone'} is setting up…</span>
            </div>
            <div className={s.setupAvatars}>
              {players.map((p) => (
                <Avatar key={p.id} name={p.name} color={p.color} photoUrl={p.photoUrl} size={54} outline={3} muted={!p.connected} />
              ))}
            </div>
          </div>
        <div className={s.settingsCard}>
          {rows.map(([label, value, keys]) => {
            const on = !!setup.justChanged && keys.includes(setup.justChanged);
            return (
              <div key={label} className={`${s.setRow} ${on ? s.setRowOn : ''}`}>
                <span>{label}</span>
                <span>
                  {value}
                  {on ? <em className={s.changedTag}>CHANGED</em> : null}
                </span>
              </div>
            );
          })}
        </div>
        </div>
      </Balanced>
    </div>
  );
}
