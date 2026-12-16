'use client';

import type { PublicPlayer, TimerView } from '@board-batikh/shared';
import type { CSSProperties } from 'react';
import { RecapPager } from '@/components/game/RecapPager';
import { useTimerLeft } from '@/components/game/Timer';
import { formatClock } from '@/components/game/useServerClock';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { BlackCard, CardBack, fillSegments, WhiteCard } from './CahArt';
import type { CahPlayView, CahProjectorView } from './types';
import { Balanced } from '@/components/game/Balanced';
import { scoreboardLabel } from '@/components/game/ChoiceSetting';
import { ScoreCheckPanel } from '@/components/game/ScoreCheck';
import s from './cah.module.css';
import { WinnerRow, useFitHeadline } from '@/components/game/WinnerRow';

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
        <path d="M12 9v4l2.5 2M9 2h6" />
      </svg>
      {ms === null ? 'No limit' : formatClock(ms)}
      {paused ? ' · kept' : ''}
    </div>
  );
}

function ScoreRow({ order, scores, players, left = false }: { order: string[]; scores: Record<string, number>; players: PublicPlayer[]; left?: boolean }) {
  const map = byId(players);
  return (
    <div className={`${s.scoreRow} ${left ? s.scoreRowLeft : ''}`}>
      {[...order]
        .sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0))
        .map((id) => {
          const p = map.get(id);
          return p ? (
            <span key={id} className={s.scoreItem}>
              <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={44} outline={3} />
              {scores[id] ?? 0}
            </span>
          ) : null;
        })}
    </div>
  );
}

/** Grid columns for the face-down / revealed answers (up to 8 answers with 9 players). */
function gridFor(plays: CahPlayView[], pick: number) {
  const n = plays.length;
  const cols = pick === 2 ? (n > 4 ? 3 : 2) : n > 6 ? 4 : n > 4 ? 3 : Math.max(n, 1);
  const size: 'medium' | 'small' = pick === 2 || n > 6 ? 'small' : 'medium';
  return { cols, size };
}

function Answer({ play, index, size, focus, pick, players, result }: { play: CahPlayView; index: number; size: 'medium' | 'small'; focus: boolean; pick: number; players: PublicPlayer[]; result: boolean }) {
  const author = play.author ? byId(players).get(play.author) : undefined;
  const faces = Array.from({ length: pick }, (_, k) => play.parts?.[k]);
  return (
    <div style={{ animationDelay: `${index * 80}ms` } as CSSProperties}>
      <div style={{ display: 'flex', gap: 10 }} className={focus ? s.focusCard : result && !play.winner ? s.dim : undefined}>
        {faces.map((part, k) => (
          <div key={k} className={s.flipCard}>
            <div className={`${s.flipInner} ${play.flipped ? s.isFlipped : ''}`}>
              <div className={s.flipBack}>
                <CardBack size={size} />
              </div>
              <div className={s.flipFace}>
                <WhiteCard size={size} text={part?.text ?? ''} dir={part?.dir} selected={result && !!play.winner} style={{ height: '100%' }} />
              </div>
            </div>
          </div>
        ))}
      </div>
      {result && author ? (
        <div className={s.author} style={{ animationDelay: `${index * 80}ms` }}>
          <Avatar name={author.name} color={author.color} photoUrl={author.photoUrl} size={36} outline={3} />
          {author.name}
        </div>
      ) : null}
    </div>
  );
}

export function CahProjector({ view, players, engine, timer, receivedAt, stickerUrl, introCredit }: { view: CahProjectorView; players: PublicPlayer[]; engine: { submitted: string[]; editing: string[]; finished: { winners: string[]; cancelled: boolean } | null }; timer: TimerView; receivedAt: number; stickerUrl: string | null; introCredit: string | null }) {
  const map = byId(players);
  const judge = map.get(view.judge);
  const judgeName = nameOf(players, view.judge);
  let body: React.ReactNode = null;

  if (engine.finished) body = <Winner view={view} players={players} finished={engine.finished} stickerUrl={stickerUrl} />;
  else if (view.stage === 'intro') body = <Intro view={view} players={players} credit={introCredit} />;
  else if (view.stage === 'choosing' || view.stage === 'writing') {
    body = (
      <>
        <div className={s.pile}>
          {[0, 1, 2, 3].map((i) => (
            <CardBack key={i} tone="black" size="medium" style={{ transform: `translate(${-i * 16}px, ${i * 12}px) rotate(${8 - i * 4}deg)`, zIndex: 4 - i, animationDelay: `${i * 0.4}s` }} />
          ))}
        </div>
        <div className={s.choosingLine}>
          {judge ? <Avatar name={judge.name} color={judge.color} photoUrl={judge.photoUrl} size={96} outline={5} /> : null}
          {view.stage === 'writing' ? `${judgeName} is writing a black card…` : `${judgeName} is choosing a black card…`}
        </div>
      </>
    );
  } else if (view.stage === 'playing' && view.black) {
    const answering = view.players.filter((id) => id !== view.judge);
    const done = engine.submitted.filter((id) => answering.includes(id));
    body = (
      <>
        <div className={s.judgeTag}>
          {judge ? <Avatar name={judge.name} color={judge.color} photoUrl={judge.photoUrl} size={70} outline={4} /> : null}
          <span>
            Judge
            <br />
            <span style={{ fontWeight: 700, color: '#cfcfcf' }}>{judgeName}</span>
          </span>
        </div>
        <TimerPill timer={timer} receivedAt={receivedAt} />
        <div className={s.centerCard}>
          {/* P1-4: never down into the instruction row (≈ 910) — long cards shrink their text instead */}
          <BlackCard text={view.black.text} pick={view.black.pick} dir={view.black.dir} size="big" fit style={{ maxHeight: 820 }} />
        </div>
        <div className={s.dropped} aria-hidden="true">
          {done.map((id, i) => (
            <CardBack key={id} size="small" style={{ left: (i % 4) * 26, top: Math.floor(i / 4) * 30 + (i % 4) * 8, transform: `rotate(${-8 + i * 4}deg)` }} />
          ))}
        </div>
        <div className={s.playRow}>
          <p>
            Pick your card{view.black.pick === 2 ? 's' : ''} on your phone · {done.length} / {answering.length} in
          </p>
          <div className={s.avatars}>
            {answering.map((id) => {
              const p = map.get(id);
              if (!p) return null;
              return (
                <span key={id} className={s.avatarWrap}>
                  <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={66} outline={4} muted={!done.includes(id) || !p.connected} />
                  {done.includes(id) ? <span className={s.tick}>✓</span> : null}
                  {engine.editing.includes(id) ? <span className={s.editing}>editing</span> : null}
                </span>
              );
            })}
          </div>
        </div>
      </>
    );
  } else if ((view.stage === 'reading' || view.stage === 'result') && view.black) {
    const result = view.stage === 'result';
    const { cols, size } = gridFor(view.plays, view.black.pick);
    const shown = view.focus !== null ? view.plays[view.focus] : undefined;
    const segments = shown?.flipped && shown.parts ? fillSegments(view.black.text, shown.parts.map((p) => p.text)) : undefined;
    const flippedCount = view.plays.filter((p) => p.flipped).length;
    const winner = map.get(view.roundWinner ?? '');
    // owner review 2026-12-12: black card left · announcement + white cards as one centred column right ·
    // footer (Next instruction | scoreboard) — nothing overlaps for up to eight answers, Pick 1 or Pick 2
    body = (
      <>
        <div className={s.readBlack}>
          <BlackCard text={view.black.text} pick={view.black.pick} dir={view.black.dir} size="big" segments={segments} fit style={{ width: 560, minHeight: result ? 720 : 760, maxHeight: result ? 860 : 930 }} />
        </div>
        <div className={s.readPanel}>
          <div className={s.readPanelInner}>
            {!result ? (
              <div className={s.readHead}>
                {judge ? <Avatar name={judge.name} color={judge.color} photoUrl={judge.photoUrl} size={64} outline={4} /> : null}
                {judgeName} is reading · {flippedCount} of {view.plays.length} flipped
              </div>
            ) : winner ? (
              <div className={s.resultLine}>
                <Avatar name={winner.name} color={winner.color} photoUrl={winner.photoUrl} size={96} outline={5} />
                <div>
                  <b>{winner.name} +1</b>
                  <span>
                    {view.final ? 'Final round' : `${nameOf(players, view.nextJudge)} judges next`} · {view.scores?.[winner.id] ?? 0} point{(view.scores?.[winner.id] ?? 0) === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
            ) : null}
            <div className={s.readGrid} style={{ gridTemplateColumns: `repeat(${cols}, auto)` }}>
              {view.plays.map((play, i) => (
                <Answer key={i} play={play} index={i} size={size} pick={view.black!.pick} focus={!result && view.focus === i} players={players} result={result} />
              ))}
            </div>
          </div>
        </div>
        {result ? (
          <div className={s.readFoot}>
            <p className={s.hint}>{view.final ? `${judgeName} taps Next to reveal the winner` : `${judgeName} taps Next on their phone`}</p>
            <ScoreRow order={view.players} scores={view.scores ?? {}} players={players} />
          </div>
        ) : null}
      </>
    );
  }

  return (
    <div className={s.root}>
      <Balanced className={s.layer} key={`${view.stage}:${view.round}:${engine.finished ? 'end' : ''}`}>
        {body}
      </Balanced>
      {view.scoreCheck && !engine.finished ? <ScoreCheckPanel players={players} standings={view.scoreCheck} title={view.stage === 'scoreboard' ? `After round ${view.round}` : 'Score Check'} note={view.stage === 'scoreboard' ? `Next judge: ${players.find((p) => p.id === view.nextJudge)?.name ?? '…'} · the next round starts by itself` : undefined} overlay={view.stage !== 'scoreboard'} /> : null}
    </div>
  );
}

function Intro({ view, players, credit }: { view: CahProjectorView; players: PublicPlayer[]; credit: string | null }) {
  const judge = byId(players).get(view.judge);
  // owner review 2026-12-12: two balanced columns (title + rules + first judge | example), centred
  // vertically; the Begin instruction and the attribution are separate lines of the footer
  return (
    <>
      <div className={s.introGrid} style={view.settings.showExample ? undefined : { gridTemplateColumns: 'minmax(0, 1100px)', justifyContent: 'center' }}>
        <div className={s.introCol}>
          <h1 className={`${s.title} ${s.introTitle}`}>
            Cards Against
            <br />
            Humanity
          </h1>
          <ol className={s.introRules}>
            <li>
              The judge picks a <b>black card</b>.
            </li>
            <li>
              Everyone else plays their funniest <b>white card</b> from their phone{view.settings.writeMode === 'slot' ? ' — or writes their own' : ''}.
            </li>
            <li>The cards land face down. The judge flips them one by one, reads them out and picks a winner.</li>
            <li>
              Round winner gets a point and judges next. <b>First to {view.settings.target} wins.</b>
            </li>
          </ol>
          <div className={s.firstJudge}>
            {judge ? <Avatar name={judge.name} color={judge.color} photoUrl={judge.photoUrl} size={90} outline={5} /> : null}
            {judge?.name ?? 'Someone'} is the first judge
          </div>
        </div>
        {view.settings.showExample ? (
          <div className={s.example}>
            <p className={`${s.label} ${s.exampleLabel}`}>Example round</p>
            <div className={s.exampleRow}>
              <BlackCard text="The best Christmas present is ___." pick={1} size="small" style={{ transform: 'rotate(-3deg)' }} />
              <div className={s.exampleWhites}>
                <WhiteCard size="small" text="Socks. Again." style={{ transform: 'rotate(4deg)' }} />
                <WhiteCard size="small" text="A very long nap." style={{ transform: 'rotate(-2deg)' }} />
                <CardBack size="small" style={{ transform: 'rotate(3deg)' }} />
              </div>
            </div>
            <p className={s.exampleNote}>Cards land face down → the judge flips them → the funniest one wins the point. Nobody knows who played what until the winner is picked.</p>
          </div>
        ) : null}
      </div>
      <div className={s.introFoot}>
        <p className={s.hint}>{judge?.name ?? 'The first judge'} taps Begin ▶ on their phone</p>
        {credit ? <p className={s.credit}>{credit}</p> : null}
      </div>
    </>
  );
}

function Winner({ view, players, finished, stickerUrl }: { view: CahProjectorView; players: PublicPlayer[]; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null }) {
  const map = byId(players);
  const scores = view.finalScores ?? {};
  const w = finished.winners.map((id) => map.get(id)).filter(Boolean) as PublicPlayer[];
  const sticker = photoSrc(stickerUrl);
  // owner 2026-12-10: every won round stays reachable (6 per page, laptop ‹ › — never silently omitted)
  const wins = w.flatMap((p) => view.wins[p.id] ?? []);
  const name = w.map((p) => p.name).join(' & ');
  // SYS-UI-04: shared winners' names wrap and fit (from 96 px, readable minimum) instead of one shrinking line
  const nameRef = useFitHeadline<HTMLHeadingElement>(w.length > 1, name, 380, 96);
  if (finished.cancelled || !w.length) {
    return (
      <>
        <h1 className={s.title} style={{ position: 'absolute', left: 110, top: 140, fontSize: 120 }}>
          {finished.cancelled ? 'Game cancelled' : 'Game over'}
        </h1>
        <p className={s.label} style={{ position: 'absolute', left: 116, top: 300 }}>
          No winner this time
        </p>
        <ScoreRow order={view.players} scores={scores} players={players} left />
        <p className={s.backLine}>Any phone: Back to menu</p>
      </>
    );
  }
  const cardW = Math.min(wins.length, 6) > 5 ? 255 : 300;
  return (
    <>
      <div className={s.winnerHead}>
        <WinnerRow
          winners={w}
          sizes={[250, 190, 140, 104]}
          maxWidth={720}
          itemClassName={s.winnerAvatar}
          stickerClassName={s.winnerSticker}
          sticker={sticker}
          stickerAlt="Cards Against Humanity sticker"
          renderAvatar={(p, size) => <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={size} outline={size > 160 ? 8 : 5} />}
        />
        <div>
          <p className={s.label}>Winner</p>
          <h1 ref={nameRef} className={s.title} style={w.length > 1 ? { whiteSpace: 'normal', overflowWrap: 'anywhere' } : { fontSize: Math.min(170, Math.floor(1900 / Math.max(name.length, 6))) }}>
            {name}
          </h1>
          <p style={{ margin: '14px 0 0', fontSize: 34, fontWeight: 800 }}>
            {scores[w[0]!.id] ?? 0} points · the most horrible person here
          </p>
        </div>
      </div>
      {wins.length ? (
        <>
          <p className={`${s.label} ${s.winsLabel}`}>Every round {w.length > 1 ? 'they' : w[0]!.name} won</p>
          <RecapPager
            items={wins}
            perPage={6}
            className={s.winsRow}
            pagerClassName={s.winsPager}
            render={(page, offset) =>
              page.map((win, j) => {
                const i = offset + j;
                return (
                  <BlackCard key={`${win.id}-${i}`} text={win.black.text} dir={win.black.dir} size="medium" segments={win.segments} style={{ width: cardW, minHeight: 330, padding: '26px 22px 30px', fontSize: 26, animationDelay: `${(offset ? 0 : 1800) + j * 80}ms`, transform: `rotate(${i % 2 ? 1.5 : -1.5}deg)` }} />
                );
              })
            }
          />
        </>
      ) : null}
      <ScoreRow order={view.players} scores={scores} players={players} left />
      <p className={s.backLine}>Any phone: Back to menu</p>
    </>
  );
}

/** Projector · CAH setup ("House rules" board): who's setting up on a big black card + the live settings as white cards. */
export function CahSetupProjector({ setup, players }: { setup: HerdSetupView; players: PublicPlayer[] }) {
  const st = setup.settings as Record<string, unknown>;
  const owner = nameOf(players, setup.owner) || 'Someone';
  const chosen = new Map((setup.packs ?? []).map((p) => [p.pack, p as { pack: string; tones?: string[] }]));
  const packNames = setup.packOptions
    .filter((p) => chosen.has(p.id))
    .map((p) => {
      const short = p.name.replace(/^CAH - /, '').replace(/^English - /, '').replace(/ - All tones$/, '');
      const tones = chosen.get(p.id)?.tones;
      return tones && tones.length < 4 ? `${short} (${tones.map((t) => t[0]!.toUpperCase() + t.slice(1)).join(', ')})` : short;
    });
  const sec = (v: unknown) => (v === 'noLimit' ? '∞ No limit' : `${v}s`);
  const rules: [string, string, string, boolean?][] = [
    ['packs', 'Packs', packNames.length ? packNames.join(' · ') : 'Pick at least one', true],
    ['target', 'Points to win', String(st.target)],
    ['handSize', 'Hand size', String(st.handSize)],
    ['pickSeconds', 'Pick timer', sec(st.pickSeconds)],
    ['options', 'Black card options', String(st.options)],
    ['swapHand', 'Swap hand', st.swapHand ? `On · ${st.swaps} swap${st.swaps === 1 ? '' : 's'}` : 'Off'],
    ['writeMode', 'Write your own', st.writeMode === 'blanks' ? `${st.blankCards} blank cards` : 'Always-on slot'],
    ['writeSeconds', 'Judge writing timer', sec(st.writeSeconds)],
    ['allowEdits', 'Edits after submit', setup.allowEdits ? 'On' : 'Off'],
    ['showExample', 'Show example', st.showExample ? 'On' : 'Off'],
    ['scoreboardEvery', 'Scoreboard', scoreboardLabel(st.scoreboardEvery)],
  ];
  const changed = setup.justChanged === 'swaps' ? 'swapHand' : setup.justChanged === 'blankCards' ? 'writeMode' : setup.justChanged;
  const connected = players.filter((p) => p.connected);
  return (
    <div className={s.root}>
      <Balanced className={s.layer}>
        <div className={s.setupCard}>
          <BlackCard text={`${owner} is setting up a game of ___.`} pick={1} size="big" style={{ width: 560, minHeight: 680, fontSize: 64 }}>
            <span className={s.setupSub}>
              Cards Against Humanity
              <br />
              first to {String(st.target)} · {String(st.handSize)} cards in hand
            </span>
          </BlackCard>
        </div>
        <div className={s.setupPlayers}>
          <b>
            Playing · {connected.length} / {players.length} connected
          </b>
          <div className={s.avatarRow}>
            {players.map((p) => (
              <Avatar key={p.id} name={p.name} color={p.color} photoUrl={p.photoUrl} size={58} outline={3} muted={!p.connected} />
            ))}
          </div>
        </div>
        <div className={s.rules}>
          <p className={s.label}>House rules</p>
          {/* 2026-12-14: with the Scoreboard setting there are 11 tiles (4 rows) — the compact tiles keep the last row on screen */}
          <div className={`${s.rulesGrid} ${rules.length > 10 ? s.rulesCompact : ''}`}>
            {rules.map(([key, label, value, wide]) => (
              <div key={key} className={`${s.rule} ${wide ? s.ruleWide : ''} ${changed === key ? s.ruleOn : ''}`}>
                {changed === key ? <span className={s.ruleTag}>JUST CHANGED</span> : null}
                <span>{label}</span>
                <b>{value}</b>
              </div>
            ))}
          </div>
        </div>
      </Balanced>
    </div>
  );
}
