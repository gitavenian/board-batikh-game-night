'use client';

import type { PublicPlayer, TimerView } from '@board-batikh/shared';
import type { CSSProperties } from 'react';
import { useTimerLeft } from '@/components/game/Timer';
import { formatClock } from '@/components/game/useServerClock';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import { CardBack, CowFace, HerdBackdrop, PinkCow, QuestionCard } from './HerdArt';
import type { HerdProjectorView, HerdSetupView } from './types';
import s from './herd.module.css';

const byId = (players: PublicPlayer[]) => new Map(players.map((p) => [p.id, p]));
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');

/** Seats on an ellipse around the question card, starting at the top, clockwise. */
function seats(n: number, cy = 500, rx = 640, ry = 360): { x: number; y: number }[] {
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(n, 1);
    return { x: 960 + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
  });
}

function TimerPill({ timer, receivedAt }: { timer: TimerView; receivedAt: number }) {
  const { ms, paused } = useTimerLeft(timer, receivedAt);
  if (timer.kind === 'none') return null;
  const warn = ms !== null && ms <= 10_000 && !paused;
  return (
    <div className={`${s.timer} ${warn ? s.timerWarn : ''}`} role="timer">
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" aria-hidden="true">
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9v4l2.5 2M9 2h6" />
      </svg>
      {ms === null ? 'No limit' : formatClock(ms)}
      {paused ? ' · kept' : ''}
    </div>
  );
}

function Seat({ p, pos, submitted, editing, cow, children, size = 80 }: { p: PublicPlayer; pos: { x: number; y: number }; submitted?: boolean; editing?: boolean; cow?: boolean; children?: React.ReactNode; size?: number }) {
  return (
    <div className={s.seat} style={{ left: pos.x, top: pos.y }}>
      <span className={s.avatarWrap}>
        <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={size} outline={6} muted={!p.connected} />
        {submitted ? (
          <span className={s.check} aria-label="locked in">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#151515" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12l5 5 9-10" />
            </svg>
          </span>
        ) : null}
        {editing ? <span className={s.editTag}>editing</span> : null}
        {cow ? <PinkCow width={92} className={s.seatCow} /> : null}
      </span>
      <span className={s.seatName}>{p.name}</span>
      {children}
    </div>
  );
}

export function HerdProjector({ view, players, engine, timer, receivedAt, stickerUrl }: { view: HerdProjectorView; players: PublicPlayer[]; engine: { submitted: string[]; editing: string[]; finished: { winners: string[]; cancelled: boolean } | null }; timer: TimerView; receivedAt: number; stickerUrl: string | null }) {
  const map = byId(players);
  const inGame = view.players.map((id) => map.get(id)).filter(Boolean) as PublicPlayer[];
  const reader = nameOf(players, view.reader);
  const cowName = nameOf(players, view.cow);
  let body: React.ReactNode = null;

  if (engine.finished) body = <Winner view={view} players={players} finished={engine.finished} stickerUrl={stickerUrl} />;
  else if (view.stage === 'intro') body = <Intro view={view} players={players} />;
  else if (view.stage === 'choosing' || view.stage === 'writing') {
    const r = map.get(view.reader);
    body = (
      <div className={s.choosing}>
        <div className={s.pile}>
          {[0, 1, 2, 3].map((i) => (
            <CardBack key={i} style={{ transform: `translate(${-i * 22}px, ${i * 18}px) rotate(${-8 + i * 3}deg)`, zIndex: 4 - i }} />
          ))}
        </div>
        <div className={s.choosingLine}>
          {r ? <Avatar name={r.name} color={r.color} photoUrl={r.photoUrl} size={96} outline={6} /> : null}
          {view.stage === 'writing' ? `${reader} is writing a question…` : `${reader} is choosing a question…`}
        </div>
      </div>
    );
  } else if (view.stage === 'answering') {
    const pos = seats(inGame.length);
    const locked = engine.submitted.filter((id) => view.players.includes(id)).length;
    body = (
      <>
        <TimerPill timer={timer} receivedAt={receivedAt} />
        <div className={s.tag}>Reader: {reader}</div>
        <div className={s.center} style={{ top: 500 }}>
          <QuestionCard label={`Question ${view.round}`} text={view.question?.text ?? ''} dir={view.question?.dir} />
        </div>
        {inGame.map((p, i) => (
          <Seat key={p.id} p={p} pos={pos[i]!} submitted={engine.submitted.includes(p.id)} editing={engine.editing.includes(p.id)} cow={view.cow === p.id} />
        ))}
        <div className={`${s.pill} ${s.hint}`}>
          Answer on your phone · {locked} / {inGame.length} locked in{view.cow ? ` · ${cowName} has the pink cow` : ''}
        </div>
      </>
    );
  } else if (view.stage === 'merging') {
    const pos = seats(inGame.length, 505, 650, 305);
    const groupOf = new Map<string, { id: string; n: number; index: number }>();
    view.groups.forEach((g, gi) => g.members.forEach((m) => groupOf.set(m, { id: g.id, n: g.members.length, index: gi + 1 })));
    body = (
      <>
        <div className={`${s.title} ${s.mergeTitle}`}>Same answer? Decide out loud</div>
        <div className={s.center} style={{ top: 470 }}>
          <QuestionCard text={view.question?.text ?? ''} dir={view.question?.dir} wave="pink" />
        </div>
        {inGame.map((p, i) => {
          const a = view.answers.find((x) => x.playerId === p.id);
          const g = groupOf.get(p.id);
          return (
            <Seat key={p.id} p={p} pos={pos[i]!} size={72} cow={view.cow === p.id}>
              {a ? (
                <span className={`${s.bubble} ${g && g.n > 1 ? s.bubbleGrouped : ''}`} dir="auto">
                  {a.text}
                  {g && g.n > 1 ? <span className={s.groupBadge}>×{g.n}</span> : null}
                </span>
              ) : (
                <span className={`${s.bubble} ${s.bubbleNone}`}>no answer</span>
              )}
            </Seat>
          );
        })}
        <div className={`${s.pill} ${s.hint}`}>{nameOf(players, view.controller)} taps the matches on their phone · then Done</div>
      </>
    );
  } else if (view.stage === 'reveal' && view.result) {
    body = <Reveal view={view} players={players} />;
  } else if (view.stage === 'scoreboard') {
    body = <CowCount view={view} players={players} />;
  }

  return (
    <div className={s.root}>
      <HerdBackdrop />
      <div className={s.layer} key={`${view.stage}:${view.round}:${engine.finished ? 'end' : ''}`}>
        {body}
      </div>
    </div>
  );
}

function Intro({ view, players }: { view: HerdProjectorView; players: PublicPlayer[] }) {
  const st = view.settings;
  const rules = [
    'Everyone answers the same question on their phone — secretly.',
    'Match the herd: give the answer most people will give.',
    st.scoring === 'classic' ? 'Everyone in the biggest group gets a cow. A tie for biggest — nobody scores.' : 'Biggest group +2 cows, second biggest +1. Groups tied at a size get nothing; a tie for biggest — nobody scores.',
    ...(st.pinkCow ? ["The only one alone with an answer gets the pink cow — you can't win while you hold it."] : []),
    `First to ${st.target} cows${st.pinkCow ? ' without the pink cow' : ''} wins.`,
  ];
  return (
    <>
      <h1 className={`${s.title} ${s.introTitle}`}>Herd Mentality</h1>
      <ol className={s.rules} style={st.showExample ? undefined : { left: 460, width: 1000 }}>
        {rules.map((r, i) => (
          <li key={r}>
            <span className={s.ruleNum}>{i + 1}</span>
            <span>{r}</span>
          </li>
        ))}
      </ol>
      {st.showExample ? (
        <div className={s.example}>
          <div className={s.exampleLabel}>EXAMPLE</div>
          <div style={{ display: 'flex', justifyContent: 'center', margin: '12px 0' }}>
            <QuestionCard size="small" text="Name something you find in a kitchen." />
          </div>
          <div style={{ display: 'flex', gap: 14, alignItems: 'flex-end', justifyContent: 'center', flexWrap: 'wrap' }}>
            <span className={s.groupBox} style={{ fontSize: 22 }}>Spoon ×1</span>
            <span className={s.groupBox} style={{ fontSize: 22 }}>Fridge ×2</span>
            <span className={`${s.groupBox} ${s.groupHerd}`} style={{ fontSize: 28 }}>
              Oven ×4
              <span className={s.groupPoints} style={{ fontSize: 18 }}>
                HERD!
              </span>
            </span>
          </div>
          {st.pinkCow ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'center', marginTop: 16, fontWeight: 900, fontSize: 22 }}>
              <PinkCow width={90} /> the one alone (Spoon) takes the pink cow
            </div>
          ) : null}
        </div>
      ) : null}
      <div className={`${s.pill} ${s.hint}`}>{nameOf(players, view.starter)} taps Begin ▶ on their phone</div>
    </>
  );
}

function Reveal({ view, players }: { view: HerdProjectorView; players: PublicPlayer[] }) {
  const map = byId(players);
  const r = view.result!;
  const groups = r.groups;
  const cowTo = r.cowTo ? nameOf(players, r.cowTo) : null;
  return (
    <>
      <div className={s.center} style={{ top: 250 }}>
        <QuestionCard text={view.question?.text ?? ''} dir={view.question?.dir} size="projector" />
      </div>
      {view.settings.pinkCow && (cowTo || view.cow) ? (
        <div className={s.cowMove} style={{ animationDelay: `${groups.length * 500}ms` }}>
          <PinkCow width={170} className={cowTo ? s.cowRun : undefined} style={cowTo ? { animationDelay: `${groups.length * 500 + 300}ms` } : undefined} />
          <span className={s.cowChip}>{cowTo ? `→ ${cowTo} (only one alone)` : `stays with ${nameOf(players, view.cow)}`}</span>
        </div>
      ) : null}
      <div className={s.reveal} style={{ top: groups.length > 6 ? 470 : 520 }}>
        {groups.map((g, i) => (
          <div key={g.id} className={s.group} style={{ animationDelay: `${i * 500}ms` } as CSSProperties}>
            <div className={`${s.groupBox} ${g.herd ? s.groupHerd : ''}`} dir="auto">
              {g.answers[0]}
              {g.answers.length > 1 ? <span className={s.groupAlt}>also: {g.answers.slice(1).join(' · ')}</span> : null}
              {g.points ? (
                <span className={s.groupPoints} style={{ animationDelay: `${groups.length * 500}ms` }}>
                  {g.herd ? 'HERD! ' : ''}+{g.points}
                </span>
              ) : null}
            </div>
            <div className={s.groupAvatars}>
              {g.members.map((m) => {
                const p = map.get(m);
                return p ? <Avatar key={m} name={p.name} color={p.color} photoUrl={p.photoUrl} size={g.members.length > 4 ? 52 : 60} outline={4} /> : null;
              })}
            </div>
            <span className={s.groupCount}>×{g.members.length}</span>
          </div>
        ))}
      </div>
      {!groups.some((g) => g.points) && groups.length ? (
        <div className={`${s.pill} ${s.hint}`} style={{ animationDelay: `${groups.length * 500}ms` }}>
          {groups.length > 1 && groups[groups.length - 1]!.members.length === groups[groups.length - 2]!.members.length ? 'Tie for the biggest herd — nobody scores' : 'All different — nobody scores'}
          {view.noAnswer.length ? ` · ${view.noAnswer.length} no answer` : ''}
        </div>
      ) : view.noAnswer.length ? (
        <div className={`${s.pill} ${s.hint}`}>{view.noAnswer.map((id) => nameOf(players, id)).join(', ')} didn&apos;t answer</div>
      ) : null}
    </>
  );
}

function CowCount({ view, players }: { view: HerdProjectorView; players: PublicPlayer[] }) {
  const map = byId(players);
  const scores = view.scores ?? {};
  const rows = [...view.players].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  const target = view.settings.target;
  const rowh = Math.min(80, Math.floor(740 / Math.max(rows.length, 1)) - 8);
  // the token strip is ~650 px wide: shrink the cows so even a target of 20 fits on one line
  const slots = Math.max(target, ...rows.map((id) => scores[id] ?? 0));
  const token = Math.max(14, Math.min(46, rowh - 18, Math.floor(650 / Math.max(slots, 1)) - 4));
  return (
    <>
      <h1 className={`${s.title} ${s.boardTitle}`}>Cow count</h1>
      {view.nextReader ? <div className={s.nextChip}>Next reader: {nameOf(players, view.nextReader)}</div> : null}
      <div className={s.rows} style={{ ['--rowh' as string]: `${rowh}px` }}>
        {rows.map((id, i) => {
          const p = map.get(id);
          const n = scores[id] ?? 0;
          return (
            <div key={id} className={`${s.row} ${view.cow === id ? s.rowCow : ''}`} style={{ animationDelay: `${i * 80}ms` }}>
              {p ? <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={Math.min(52, rowh - 12)} outline={3} /> : <span />}
              <span className={s.rowName}>{p?.name ?? 'Player'}</span>
              <span className={s.tokens}>
                {Array.from({ length: Math.max(target, n) }, (_, k) => (
                  <CowFace key={k} size={token} empty={k >= n} />
                ))}
              </span>
              <span className={s.rowScore}>{n}</span>
              <span>{view.cow === id ? <PinkCow width={80} /> : null}</span>
            </div>
          );
        })}
      </div>
      <div className={`${s.pill} ${s.hint}`} style={{ bottom: 40 }}>
        First to {target}
        {view.cow ? ` · ${nameOf(players, view.cow)} holds the pink cow (can't win while holding it)` : ''}
      </div>
    </>
  );
}

function Winner({ view, players, finished, stickerUrl }: { view: HerdProjectorView; players: PublicPlayer[]; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null }) {
  const map = byId(players);
  const scores = view.finalScores ?? {};
  const w = finished.winners.map((id) => map.get(id)).filter(Boolean) as PublicPlayer[];
  const headline = finished.cancelled ? 'Game cancelled' : w.length ? `${w.map((p) => p.name).join(' & ')} ${w.length > 1 ? 'lead' : 'leads'} the herd!` : 'Game over';
  const sticker = photoSrc(stickerUrl);
  const order = [...view.players].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  return (
    <>
      <h1 className={`${s.title} ${s.winnerName}`} style={{ fontSize: Math.min(76, Math.floor(1700 / (headline.length * 0.82))) }}>
        {headline}
      </h1>
      {!finished.cancelled && w[0] ? (
        <div className={s.winnerSub}>
          {scores[w[0].id] ?? 0} cows · {view.cow === w[0].id ? 'with the pink cow' : 'no pink cow'}
        </div>
      ) : null}
      {!finished.cancelled && w[0] ? (
        <div className={s.winnerAvatar}>
          <span className={s.avatarWrap} style={{ display: 'inline-block' }}>
            <Avatar name={w[0].name} color={w[0].color} photoUrl={w[0].photoUrl} size={320} outline={10} />
            {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
            {sticker ? <img className={s.winnerSticker} src={sticker} alt="Herd Mentality sticker" /> : null}
          </span>
        </div>
      ) : null}
      {view.settings.pinkCow ? (
        <div className={s.pen} style={finished.cancelled ? { left: 750 } : undefined}>
          <div className={s.fence} />
          <PinkCow width={220} className={s.penCow} />
        </div>
      ) : null}
      <div className={s.strip}>
        {order.map((id) => {
          const p = map.get(id);
          return p ? (
            <span key={id} className={s.stripItem}>
              <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={44} outline={3} />
              {p.name} · {scores[id] ?? 0}
              {view.cow === id ? <PinkCow width={46} /> : null}
            </span>
          ) : null;
        })}
      </div>
    </>
  );
}

/** Projector · Herd setup (Herd-Setup board): who's setting up + the live settings panel. */
export function HerdSetupProjector({ setup, players }: { setup: HerdSetupView; players: PublicPlayer[] }) {
  const st = setup.settings as Record<string, unknown>;
  const chosen = new Set((setup.packs ?? []).map((p) => p.pack));
  const packNames = setup.packOptions.filter((p) => chosen.has(p.id)).map((p) => p.name.replace(/^Herd - /, ''));
  const sec = (v: unknown) => (v === 'noLimit' ? 'No limit' : `${v}s`);
  const rows: [string, string, string][] = [
    ['packs', 'Question packs', packNames.length ? packNames.join(' · ') : 'none'],
    ['scoring', 'Scoring', st.scoring === 'ranked' ? 'Ranked' : 'Classic'],
    ['target', 'Points to win', String(st.target)],
    ['answerSeconds', 'Answer timer', sec(st.answerSeconds)],
    ['writeSeconds', 'Write timer', sec(st.writeSeconds)],
    ['pinkCow', 'Pink cow', st.pinkCow ? 'On' : 'Off'],
    ['options', 'Question options', String(st.options)],
    ['showExample', 'Show example', st.showExample ? 'On' : 'Off'],
    ['allowEdits', 'Edit after submit', setup.allowEdits ? 'On' : 'Off'],
  ];
  const connected = players.filter((p) => p.connected).length;
  return (
    <div className={s.root}>
      <HerdBackdrop />
      <div className={s.layer}>
        <h1 className={`${s.title} ${s.setupTitle}`}>
          Herd
          <br />
          Mentality
        </h1>
        <div className={s.setupBy}>
          {nameOf(players, setup.owner)} is setting up…
          <div style={{ fontSize: 26, color: '#555', marginTop: 8 }}>{connected} connected</div>
        </div>
        <div className={s.setupPanel}>
          {rows.map(([key, label, value]) => (
            <div key={key} className={`${s.setupRow} ${setup.justChanged === key ? s.setupRowOn : ''}`}>
              <span>{label}</span>
              <span className={s.setupValue}>{value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
