'use client';

import type { PublicPlayer, TimerView } from '@board-batikh/shared';
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { RecapPager } from '@/components/game/RecapPager';
import { useTimerLeft } from '@/components/game/Timer';
import { formatClock } from '@/components/game/useServerClock';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import { CardBack, CowFace, PinkCow, QuestionCard } from './HerdArt';
import type { HerdProjectorView, HerdSetupView } from './types';
import { BALANCE_BAND, Balanced } from '@/components/game/Balanced';
import { scoreboardLabel } from '@/components/game/ChoiceSetting';
import { ScoreCheckPanel } from '@/components/game/ScoreCheck';
import s from './herd.module.css';
import { WinnerRow, useFitHeadline } from '@/components/game/WinnerRow';

const byId = (players: PublicPlayer[]) => new Map(players.map((p) => [p.id, p]));
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');

/** Seat block size (avatar + name + answer bubble, max 2 lines) and the clearance kept from the card. */
export const SEAT_W = 280;
export const SEAT_H = 190;
const GAP = 24;

/** Question-card width for the circle: smaller with more players (owner 2026-12-09: 9 players must fit). */
export function ringCardWidth(n: number): number {
  return n >= 8 ? 500 : n >= 6 ? 540 : 600;
}

/**
 * Seats around the question card (owner correction 2026-12-09: no avatar, name or answer may touch the
 * card, for any number of players up to nine). Seat centres are spread evenly along a rectangle drawn
 * around the card at a distance of half a seat + a gap, starting at the top centre, clockwise — so every
 * seat block stays completely outside the card. Pure; exported for the layout test.
 */
export function seats(n: number, cy = 500, cardW = 600): { x: number; y: number }[] {
  const cardH = (cardW * 5) / 7;
  // owner HM-01 2026-12-14: with 9 seats two neighbours around a bottom corner were 256 px apart (< a 280 px seat) →
  // spread the ring 40 px wider on each side for 9 players (stays clear of the corner note and the screen edges)
  const hw = cardW / 2 + SEAT_W / 2 + GAP + (n >= 9 ? 40 : 0);
  const hh = cardH / 2 + SEAT_H / 2 + GAP;
  const per = 4 * hw + 4 * hh;
  return Array.from({ length: n }, (_, i) => {
    let t = (per * i) / Math.max(n, 1);
    // walk the rectangle clockwise from the top centre
    const legs: [number, (d: number) => { x: number; y: number }][] = [
      [hw, (d) => ({ x: d, y: -hh })],
      [2 * hh, (d) => ({ x: hw, y: -hh + d })],
      [2 * hw, (d) => ({ x: hw - d, y: hh })],
      [2 * hh, (d) => ({ x: -hw, y: hh - d })],
      [hw, (d) => ({ x: -hw + d, y: -hh })],
    ];
    for (const [len, at] of legs) {
      if (t <= len) {
        const p = at(t);
        return { x: 960 + p.x, y: cy + p.y };
      }
      t -= len;
    }
    return { x: 960, y: cy - hh };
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
    const cardW = ringCardWidth(inGame.length);
    const pos = seats(inGame.length, 520, cardW);
    const locked = engine.submitted.filter((id) => view.players.includes(id)).length;
    body = (
      <>
        <TimerPill timer={timer} receivedAt={receivedAt} />
        <div className={s.tag}>Reader: {reader}</div>
        <div className={s.center} style={{ top: 520 }}>
          <QuestionCard text={view.question?.text ?? ''} dir={view.question?.dir} style={{ width: cardW }} />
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
    const cardW = ringCardWidth(inGame.length);
    const pos = seats(inGame.length, 520, cardW);
    const groupOf = new Map<string, { id: string; n: number; index: number }>();
    view.groups.forEach((g, gi) => g.members.forEach((m) => groupOf.set(m, { id: g.id, n: g.members.length, index: gi + 1 })));
    body = (
      <>
        <div className={`${s.title} ${s.mergeTitle}`}>Same answer? Decide out loud</div>
        <div className={s.center} style={{ top: 520 }}>
          <QuestionCard text={view.question?.text ?? ''} dir={view.question?.dir} wave="pink" style={{ width: cardW }} />
        </div>
        {inGame.map((p, i) => {
          const a = view.answers.find((x) => x.playerId === p.id);
          const g = groupOf.get(p.id);
          return (
            <Seat key={p.id} p={p} pos={pos[i]!} size={72} cow={view.cow === p.id}>
              {a ? (
                <span className={`${s.bubble} ${g && g.n > 1 ? s.bubbleGrouped : ''}`} dir="auto">
                  <span className={s.bubbleText}>
                    {a.text}
                    {g && g.n > 1 ? <span className={s.groupBadge}>×{g.n}</span> : null}
                  </span>
                </span>
              ) : (
                <span className={`${s.bubble} ${s.bubbleNone}`}>no answer</span>
              )}
            </Seat>
          );
        })}
        {/* owner HM-01 2026-12-14: a small corner note OUTSIDE the player ring (bottom-left corner — the laptop ⚙️ is bottom-right — clear of every
            seat for 4…9 players) — never over an avatar, name or answer */}
        <div className={s.cornerHint} data-anchor="corner" role="status">
          <b>{nameOf(players, view.controller)}</b> taps the matches on their phone, then Done
        </div>
      </>
    );
  } else if (view.stage === 'reveal' && view.result) {
    body = <Reveal view={view} players={players} />;
  } else if (view.stage === 'scoreboard') {
    body = <CowCount view={view} players={players} />;
  }

  return (
    <div className={s.root}>
      <Balanced className={s.layer} key={`${view.stage}:${view.round}:${engine.finished ? 'end' : ''}`}>
        {body}
      </Balanced>
      {view.scoreCheck && !engine.finished ? <ScoreCheckPanel players={players} standings={view.scoreCheck} note="Including this round" /> : null}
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
          {/* owner HM-01 2026-12-12: a projector-sized example card (36 px text), badge above the box like the real reveal */}
          <div style={{ display: 'flex', justifyContent: 'center', margin: '14px 0 10px' }}>
            <QuestionCard size="small" className={s.exampleCard} text="Name something you find in a kitchen." />
          </div>
          <div className={s.exampleGroups}>
            {[
              ['Spoon ×1', false],
              ['Fridge ×2', false],
              ['Oven ×4', true],
            ].map(([label, herd]) => (
              <span key={label as string} className={s.exampleGroup}>
                <span className={s.groupBadgeRow} style={{ height: 38, marginBottom: 6 }}>
                  {herd ? (
                    <span className={s.groupPoints} style={{ fontSize: 22 }}>
                      HERD! +{st.scoring === 'classic' ? 1 : 2}
                    </span>
                  ) : null}
                </span>
                <span className={`${s.groupBox} ${herd ? s.groupHerd : ''}`} style={{ fontSize: herd ? 26 : 22, padding: '10px 20px' }}>
                  {label}
                </span>
              </span>
            ))}
          </div>
          {st.pinkCow ? (
            <div className={s.exampleNote}>
              <PinkCow width={96} /> the one alone (Spoon) takes the pink cow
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
  const n = groups.length;
  // owner HM-05 2026-12-12: one vertically balanced composition (card · pink-cow notice · groups) — the
  // card shrinks as the groups need a second row, so nine players / nine groups still fit above the pill
  const cardW = n > 6 ? 420 : n > 4 ? 500 : 580;
  const qtext = n > 6 ? '36px' : n > 4 ? '42px' : '46px';
  const anyPoints = groups.some((g) => g.points);
  // P1-4 (2026-12-14): long answers (up to 60 characters) in many groups made the rows taller than the stage —
  // the last row ran under the bottom note / off screen. Measure: first shrink the answer text (to 70 %), then scale
  // the whole composition down from the top so every group stays on the stage.
  const stage = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const note = useRef<HTMLDivElement | null>(null);
  const fitKey = groups.map((g) => g.answers.join('|')).join('§') + `#${n}#${anyPoints}`;
  useLayoutEffect(() => {
    let alive = true;
    const run = () => {
      const st = stage.current;
      const el = inner.current;
      if (!alive || !st || !el) return;
      // <Balanced> top-aligns a composition taller than its band at the band top, so fit into that band: from its top
      // to `gap` above the bottom note (layout px in the shared layer — the note's pop-in animation does not count)
      const bandBottom = note.current ? note.current.offsetTop - BALANCE_BAND.gap : 1080 - BALANCE_BAND.bottom;
      const room = Math.min(st.clientHeight, bandBottom - BALANCE_BAND.top);
      let f = 1;
      el.style.setProperty('--gfit', '1');
      el.style.transform = '';
      el.style.marginTop = '';
      while (f > 0.7 && el.offsetHeight > room + 1) {
        f = Math.round((f - 0.05) * 100) / 100;
        el.style.setProperty('--gfit', String(f));
      }
      // centred in the (taller) stage it could still reach the note → keep it at the top of the stage instead
      if (el.offsetHeight > 2 * room - st.clientHeight) el.style.marginTop = '0';
      if (el.offsetHeight > room + 1) {
        el.style.transformOrigin = 'top center';
        el.style.transform = `scale(${Math.max(0.55, room / el.offsetHeight).toFixed(3)})`;
      }
    };
    run();
    void document.fonts?.ready.then(run);
    return () => {
      alive = false;
    };
  }, [fitKey]);
  const showCow = view.settings.pinkCow && (cowTo || view.cow);
  const tie = (view.tiedLead ?? []).length > 1;
  return (
    <>
      <div className={s.revealStage} ref={stage}>
        <div className={s.revealInner} ref={inner} style={{ ['--rgap' as string]: n > 4 ? '40px' : '52px', ['--rowgap' as string]: n > 6 ? '26px' : '36px' }}>
          <div className={s.revealTop}>
            <span />
            <QuestionCard text={view.question?.text ?? ''} dir={view.question?.dir} size="projector" style={{ width: cardW, ['--qtext' as string]: qtext }} />
            {showCow ? (
              <div className={s.cowMove} style={{ animationDelay: `${n * 500}ms` }}>
                <PinkCow width={n > 6 ? 140 : 170} className={cowTo ? s.cowRun : undefined} style={cowTo ? { animationDelay: `${n * 500 + 300}ms` } : undefined} />
                <span className={s.cowChip}>{cowTo ? `→ ${cowTo} (only one alone)` : `stays with ${nameOf(players, view.cow)}`}</span>
              </div>
            ) : (
              <span />
            )}
          </div>
          <div className={s.reveal}>
            {groups.map((g, i) => (
              <div key={g.id} className={s.group} style={{ animationDelay: `${i * 500}ms` } as CSSProperties}>
                {/* owner HM-08 2026-12-12: the badge has its own row (reserved for every group when any scores) — never over the answer */}
                {anyPoints ? (
                  <div className={s.groupBadgeRow}>
                    {g.points ? (
                      <span className={s.groupPoints} style={{ animationDelay: `${n * 500}ms` }}>
                        {g.herd ? 'HERD! ' : ''}+{g.points}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                <div className={`${s.groupBox} ${g.herd ? s.groupHerd : ''}`} dir="auto">
                  {g.answers[0]}
                  {g.answers.length > 1 ? <span className={s.groupAlt}>also: {g.answers.slice(1).join(' · ')}</span> : null}
                </div>
                <div className={s.groupAvatars}>
                  {g.members.map((m) => {
                    const p = map.get(m);
                    return p ? <Avatar key={m} name={p.name} color={p.color} photoUrl={p.photoUrl} size={g.members.length > 4 || n > 6 ? 52 : 60} outline={4} /> : null;
                  })}
                </div>
                <span className={s.groupCount}>×{g.members.length}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      {!anyPoints && groups.length ? (
        <div ref={note} className={`${s.pill} ${s.hint}`} style={{ animationDelay: `${n * 500}ms` }}>
          {groups.length > 1 && groups[groups.length - 1]!.members.length === groups[groups.length - 2]!.members.length ? 'Tie for the biggest herd — nobody scores' : 'All different — nobody scores'}
          {view.noAnswer.length ? ` · ${view.noAnswer.length} no answer` : ''}
          {tie ? <TieLine /> : null}
        </div>
      ) : view.noAnswer.length || tie ? (
        <div ref={note} className={`${s.pill} ${s.hint}`} style={tie ? { animationDelay: `${n * 500}ms` } : undefined}>
          {view.noAnswer.length ? <>{view.noAnswer.map((id) => nameOf(players, id)).join(', ')} didn&apos;t answer</> : null}
          {tie ? <TieLine first={!view.noAnswer.length} /> : null}
        </div>
      ) : null}
    </>
  );
}

/**
 * HM-UI-10 (owner 2026-12-16, wording only): eligible leaders tied at/above the target → the game simply continues.
 * Lives in the screen's bottom note (an anchored element), so it never covers answers, avatars, scores or the cow art.
 */
function TieLine({ first = false }: { first?: boolean }) {
  return (
    <b className={`${s.tieLine} ${first ? s.tieFirst : ''}`} role="status" data-tie-note="">
      Tied for the lead! Keep playing until one eligible player pulls ahead.
    </b>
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
        {(view.tiedLead ?? []).length > 1 ? <TieLine first /> : null}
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
  // owner 2026-12-09: the actual question cards the winner won, with their winning answers
  // HM-UI-09 (owner 2026-12-16): with shared winners every winner's own won rounds stay reachable, grouped by
  // winner and labelled with their avatar + name (a round two winners won together appears under each of them)
  const won = finished.cancelled ? [] : w.flatMap((p) => (view.moments?.[p.id] ?? []).map((m) => ({ p, m })));
  const sharedWin = w.length > 1;
  // SYS-UI-04: one line while it fits at a readable size; many shared winners' names wrap (≤ 3 lines) instead
  const oneLine = Math.min(84, Math.floor(1700 / (headline.length * 0.82)));
  const wrapName = sharedWin && oneLine < 44;
  const nameRef = useFitHeadline<HTMLHeadingElement>(wrapName, headline, 190, 44, 36);
  return (
    <>
      {!finished.cancelled && w[0] ? (
        <WinnerRow
          winners={w}
          sizes={[240, 200, 160, 120]}
          className={s.winnerAvatar}
          itemClassName={s.avatarWrap}
          itemStyle={() => ({ display: 'inline-block' })}
          stickerClassName={s.winnerSticker}
          sticker={sticker}
          stickerAlt="Herd Mentality sticker"
          renderAvatar={(p, size) => <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={size} outline={size > 160 ? 10 : 6} />}
        />
      ) : null}
      <h1
        ref={nameRef}
        className={`${s.title} ${s.winnerName} ${wrapName ? s.winnerNameWrap : ''}`}
        style={wrapName ? undefined : { fontSize: oneLine, top: finished.cancelled ? 260 : undefined }}
      >
        {headline}
      </h1>
      {!finished.cancelled && w[0] ? (
        <div className={s.winnerSub}>
          {sharedWin
            ? `${scores[w[0].id] ?? 0} cows each${view.cow && w.some((p) => p.id === view.cow) ? ` · ${nameOf(players, view.cow)} has the pink cow` : ''}`
            : `${scores[w[0].id] ?? 0} cows · ${view.cow === w[0].id ? 'with the pink cow' : 'no pink cow'}`}
        </div>
      ) : null}
      {won.length ? (
        // owner 2026-12-10: every won round stays reachable (5 per page, laptop ‹ › — never silently omitted)
        <RecapPager
          items={won}
          perPage={5}
          className={sharedWin ? s.wonRowStacked : s.wonRow}
          pagerClassName={s.wonPager}
          stackClassName={sharedWin ? s.wonStack : undefined}
          render={(page, offset) =>
            page.map(({ p, m }, j) => (
            <div key={`${p.id}-${m.id ?? `${m.round}-${offset + j}`}`} className={s.wonCard} style={{ animationDelay: `${(offset ? 0 : 1800) + j * 80}ms` }} data-recap-of={p.id}>
              {sharedWin ? (
                <span className={s.wonWho}>
                  <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={30} outline={2} />
                  {p.name}
                </span>
              ) : null}
              <span className={s.wonQ} dir={m.dir ?? 'auto'}>
                {m.question}
              </span>
              <span className={s.wonA}>
                <b dir="auto">{m.answer}</b> with {m.others} {m.others === 1 ? 'other' : 'others'}
              </span>
            </div>
            ))
          }
        />
      ) : null}
      {view.settings.pinkCow ? (
        // the pen: pickets behind, the pink cow standing ON the green ground in front of them (Herd-Winner board)
        <div className={`${s.pen} ${won.length && sharedWin ? s.penShared : ''}`} aria-hidden="true">
          <div className={s.pickets}>
            {Array.from({ length: 16 }, (_, i) => (
              <span key={i} className={s.picket} />
            ))}
          </div>
          <div className={s.ground} />
          <PinkCow width={150} className={s.penCow} />
        </div>
      ) : null}
      <div className={s.strip}>
        {order.map((id) => {
          const p = map.get(id);
          return p ? (
            <span key={id} className={s.stripItem}>
              <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={44} outline={3} />
              {scores[id] ?? 0}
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
  const sec = (v: unknown) => (v === 'noLimit' ? '∞ No limit' : `${v}s`);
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
    ['scoreboardEvery', 'Scoreboard', scoreboardLabel(st.scoreboardEvery)],
  ];
  const connected = players.filter((p) => p.connected).length;
  return (
    <div className={s.root}>
      <Balanced className={s.layer}>
        <h1 className={`${s.title} ${s.setupTitle}`}>
          Herd
          <br />
          Mentality
        </h1>
        <div className={s.setupBy}>
          {nameOf(players, setup.owner)} is setting up…
          <div style={{ fontSize: 26, color: '#555', marginTop: 8 }}>
            Playing · {connected} / {players.length} connected
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14, maxWidth: 620 }}>
            {players.map((p) => (
              <Avatar key={p.id} name={p.name} color={p.color} photoUrl={p.photoUrl} size={58} outline={4} muted={!p.connected} />
            ))}
          </div>
        </div>
        <div className={s.setupPanel}>
          {rows.map(([key, label, value]) => (
            <div key={key} className={`${s.setupRow} ${setup.justChanged === key ? s.setupRowOn : ''}`}>
              <span>{label}</span>
              <span className={s.setupValue}>{value}</span>
            </div>
          ))}
        </div>
      </Balanced>
    </div>
  );
}
