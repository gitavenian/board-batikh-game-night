'use client';

import type { PublicPlayer, TimerView } from '@board-batikh/shared';
import type { ReactNode } from 'react';
import { Balanced } from '@/components/game/Balanced';
import { scoreboardLabel } from '@/components/game/ChoiceSetting';
import { RecapPager } from '@/components/game/RecapPager';
import { ScoreCheckPanel } from '@/components/game/ScoreCheck';
import { useTimerLeft } from '@/components/game/Timer';
import { formatClock } from '@/components/game/useServerClock';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { Board, HuesTitle, idx, parseCoord, Pin } from './HuesArt';
import type { HuesProjectorView } from './types';
import s from './hues.module.css';
import { WinnerRow, sharedHeadline, useFitHeadline } from '@/components/game/WinnerRow';

type Engine = { submitted: string[]; editing: string[]; finished: { winners: string[]; cancelled: boolean } | null };
const byId = (players: PublicPlayer[]) => new Map(players.map((p) => [p.id, p]));
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');

function TimerPill({ timer, receivedAt }: { timer: TimerView; receivedAt: number }) {
  const { ms } = useTimerLeft(timer, receivedAt);
  if (timer.kind === 'none') return null;
  return <span className={s.timer}>⏱ {ms === null ? 'No limit' : formatClock(ms)}</span>;
}

/** Title · centre info · cue giver — one row above the board. */
function TopBar({ players, giver, center }: { players: PublicPlayer[]; giver: string; center: ReactNode }) {
  const g = byId(players).get(giver);
  return (
    <div className={s.topBar}>
      <HuesTitle size={60} />
      <div className={s.topCenter}>{center}</div>
      <div className={s.giverBox}>
        <Pin player={g} size={70} />
        <div>
          <b>CUE GIVER</b>
          <small>{g?.name ?? ''}</small>
        </div>
      </div>
    </div>
  );
}

/**
 * Hues and Cues · projector (boards screens/hues/*). The projector never receives the target or the 4 options before
 * the reveal (server view); markers are public and appear live. Every screen is one centred column (Balanced).
 */
export function HuesProjector({ view, players, engine, timer, receivedAt, stickerUrl }: { view: HuesProjectorView; players: PublicPlayer[]; engine: Engine; timer: TimerView; receivedAt: number; stickerUrl: string | null }) {
  const map = byId(players);
  let body: ReactNode = null;
  const board = (cell = 38, extra: Partial<Parameters<typeof Board>[0]> = {}) => <Board hex={view.board} cell={cell} markers={view.markers} players={players} {...extra} />;
  if (engine.finished) body = <Winner view={view} players={players} finished={engine.finished} stickerUrl={stickerUrl} />;
  else if (view.stage === 'intro') body = <Intro view={view} players={players} />;
  else if (view.stage === 'picking' || view.stage === 'tbPicking') {
    body = (
      <div className={s.stack}>
        <TopBar players={players} giver={view.giver} center={<span className={s.banner}>{view.stage === 'tbPicking' ? 'Tiebreaker · ' : ''}{nameOf(players, view.giver)} is picking a colour…</span>} />
        {board(38, view.stage === 'tbPicking' ? { markers: [] } : {})}
        <span className={s.timerRowP}>
          <TimerPill timer={timer} receivedAt={receivedAt} />
        </span>
      </div>
    );
  } else if (view.stage === 'cue1' || view.stage === 'cue2' || view.stage === 'tbCue') {
    body = (
      <div className={s.stack}>
        <TopBar players={players} giver={view.giver} center={<span className={s.banner}>Listen 👂 · {view.stage === 'cue2' ? 'up to 2 words' : '1 word'}</span>} />
        {board(38, view.stage === 'tbCue' ? { markers: [] } : {})}
        <p className={s.banner} style={{ fontSize: 34 }}>
          {view.stage === 'cue2' && view.settings.allowSkip ? `${nameOf(players, view.giver)} says the second cue — or skips it` : `${nameOf(players, view.giver)} says the cue out loud, then taps Clue given`}
        </p>
      </div>
    );
  } else if ((view.stage === 'place1' || view.stage === 'place2') && view.placer) {
    const placed = new Set(view.markers.filter((m) => m.round === (view.stage === 'place2' ? 2 : 1)).map((m) => m.player));
    body = (
      <div className={s.stack}>
        <TopBar
          players={players}
          giver={view.giver}
          center={
            <>
              <span className={s.banner}>{nameOf(players, view.placer)}’s turn</span>
              <TimerPill timer={timer} receivedAt={receivedAt} />
            </>
          }
        />
        {board(38)}
        <div className={s.strip}>
          {view.placeOrder.map((id) => (
            <span key={id} className={`${s.stripItem} ${id === view.placer ? s.stripNow : placed.has(id) ? '' : s.stripWait}`}>
              <Pin player={map.get(id)} size={60} />
              <span>
                {placed.has(id) ? '✓ ' : ''}
                {nameOf(players, id)}
              </span>
            </span>
          ))}
        </div>
      </div>
    );
  } else if ((view.stage === 'reveal' || view.stage === 'scoreboard') && view.target) body = <Reveal view={view} players={players} />;
  else if (view.stage === 'tbPlace' || view.stage === 'tbReveal') {
    const tb = view.tiebreak;
    const reveal = view.stage === 'tbReveal' && tb?.target;
    const picks = reveal && tb?.picks ? Object.entries(tb.picks).map(([player, coord]) => ({ player, coord })) : [];
    body = (
      <div className={s.stack}>
        <TopBar players={players} giver={view.giver} center={<span className={s.banner}>{reveal ? 'Closest wins!' : 'TIE! Place one hidden marker'}</span>} />
        {/* HC-UI-01 (owner 2026-12-16): a slightly smaller board so the whole tiebreak column (heading, board, tied
            players, result) fits the TV-safe band and the heading sits below the decorative top border */}
        {reveal ? <Board hex={view.board} cell={34} markers={picks} players={players} target={tb!.target} /> : board(34, { markers: [] })}
        <div className={s.strip}>
          {view.tied.map((id) => (
            <span key={id} className={`${s.stripItem} ${reveal || engine.submitted.includes(id) ? '' : s.stripWait}`}>
              <Pin player={map.get(id)} size={60} />
              <span>{reveal ? nameOf(players, id) : engine.submitted.includes(id) ? '✓ locked' : nameOf(players, id)}</span>
            </span>
          ))}
        </div>
        {reveal && tb?.winners ? <p className={s.banner}>{tb.winners.map((id) => nameOf(players, id)).join(' & ')} {tb.winners.length > 1 ? 'share the win' : 'wins'}!</p> : null}
      </div>
    );
  }
  const key = `${view.stage}:${view.round}:${engine.finished ? 'end' : ''}`;
  return (
    <div className={s.root}>
      <Balanced className={s.layer} top={84} key={key}>
        {body}
      </Balanced>
      {view.synthetic ? <span className={s.synthetic}>Synthetic test board (not the original colours)</span> : null}
      {view.stage === 'scoreboard' && !engine.finished ? <ScoreCheckPanel players={players} standings={view.scores} title="Standings" note="The next cue giver starts by themselves in a moment" /> : null}
      {view.scoreCheck && !engine.finished ? <ScoreCheckPanel players={players} standings={view.scoreCheck} /> : null}
    </div>
  );
}

function Reveal({ view, players }: { view: HuesProjectorView; players: PublicPlayer[] }) {
  const map = byId(players);
  const t = parseCoord(view.target)!;
  const rows: [number, number] = [Math.max(0, Math.min(15 - 6, t.row - 3)), 0];
  rows[1] = Math.min(15, rows[0] + 6);
  const cols: [number, number] = [Math.max(0, Math.min(29 - 6, t.col - 3)), 0];
  cols[1] = Math.min(29, cols[0] + 6);
  const pts = view.roundPoints ?? {};
  return (
    <div className={s.stack}>
      <TopBar
        players={players}
        giver={view.giver}
        center={
          <>
            <span className={s.targetChip} style={{ background: view.board[idx(t.row, t.col)] }}>
              {view.target}
            </span>
            <span className={s.banner}>The colour</span>
          </>
        }
      />
      <div className={s.revealRow}>
        <Board hex={view.board} cell={29} markers={view.markers} players={players} target={view.target} dimOutside />
        <Board hex={view.board} cell={74} markers={view.markers} players={players} target={view.target} rows={rows} cols={cols} badges />
      </div>
      <div className={s.legend}>
        <span>On the colour +3</span>
        <span>Inside the frame +2</span>
        <span>Touching +1</span>
      </div>
      <div className={s.points}>
        {view.players
          .filter((p) => p !== view.giver)
          .map((id) => (
            <span key={id} className={s.pointItem}>
              <Pin player={map.get(id)} size={44} />+{pts[id] ?? 0}
            </span>
          ))}
        <span className={`${s.pointItem} ${s.pointGiver}`}>
          <Pin player={map.get(view.giver)} size={44} />+{pts[view.giver] ?? 0} CUE GIVER
        </span>
      </div>
    </div>
  );
}

function Intro({ view, players }: { view: HuesProjectorView; players: PublicPlayer[] }) {
  const map = byId(players);
  const COL = ['#9b3a2a', '#e86a7c', '#a9b6dd', '#2f7fd1'];
  const rules = [
    <>
      The <b>cue giver</b> secretly picks a colour.
    </>,
    <>
      They say a <b>1-word cue</b>. Everyone places a marker, one by one.
    </>,
    <>
      Then a cue of <b>up to 2 words</b> → a second marker each (reverse order).
    </>,
    <>
      The frame drops: exact <b>3</b> · inside <b>2</b> · touching <b>1</b>. Cue giver gets <b>+1 per marker inside</b>.
    </>,
  ];
  return (
    <>
      <div className={s.stack}>
        <HuesTitle size={150} />
        <div className={s.introCols}>
          <div className={s.introLeft}>
            <ol className={s.rules}>
              {rules.map((r, i) => (
                <li key={i}>
                  <span className={s.ruleNum} style={{ background: COL[i] }}>
                    {i + 1}
                  </span>
                  <span>{r}</span>
                </li>
              ))}
            </ol>
            <div className={s.cueRules}>
              <b>CUE RULES</b>
              No colour names · no “lighter / darker” · no pointing at things in the room · no board letters or numbers
            </div>
          </div>
          {view.settings.showExample ? (
            <div className={s.example}>
              <span className={s.exampleTag}>EXAMPLE</span>
              <span>The frame around the colour</span>
              <Board hex={view.board} cell={56} players={players} target="I4" rows={[6, 11]} cols={[1, 7]} />
              <span>On the colour +3 · inside the frame +2 · touching +1</span>
            </div>
          ) : null}
        </div>
        <div className={s.giversRow}>
          Cue givers:
          {view.order.map((id) => (
            <Avatar key={id} name={map.get(id)?.name ?? '?'} color={map.get(id)?.color ?? '#888'} photoUrl={map.get(id)?.photoUrl} size={44} outline={2} />
          ))}
          <span>
            · {view.rounds} turns · {nameOf(players, view.order[0])} taps Begin ▶
          </span>
        </div>
      </div>
    </>
  );
}

function Winner({ view, players, finished, stickerUrl }: { view: HuesProjectorView; players: PublicPlayer[]; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null }) {
  const map = byId(players);
  const scores = view.finalScores ?? {};
  const w = finished.winners.map((id) => map.get(id)).filter(Boolean) as PublicPlayer[];
  // SYS-UI-04: shared winners' names wrap and fit the stage (a single winner keeps the original size)
  const nameRef = useFitHeadline<HTMLHeadingElement>(w.length > 1, w.map((p) => p.id).join(','), 300);
  const sticker = photoSrc(stickerUrl);
  const order = [...view.players].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  return (
    <>
      <div className={s.stack}>
        <HuesTitle size={56} />
        {finished.cancelled || !w.length ? (
          <h1 className={s.winnerName}>{finished.cancelled ? 'Game cancelled' : 'Game over'}</h1>
        ) : (
          <div className={s.winner}>
            <WinnerRow
              winners={w}
              sizes={[210, 210, 160, 116]}
              className={s.winnerAvatars}
              itemClassName={s.winnerWrap}
              stickerClassName={s.winnerSticker}
              sticker={sticker}
              stickerAlt="Hues and Cues sticker"
              renderAvatar={(p, size) => <Pin player={p} size={size} />}
            />
            <h1 ref={nameRef} className={s.winnerName} style={w.length > 1 ? sharedHeadline : undefined}>
              {w.map((p) => p.name).join(' & ')} {w.length > 1 ? 'WIN' : 'WINS'}!
            </h1>
            <p className={s.winnerSub}>{scores[w[0]!.id] ?? 0} points</p>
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
                  <Pin player={p} size={52} />
                  {scores[id] ?? 0}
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

/** Projector · Hues setup: title + "{name} is setting up…" | settings (balanced together). */
export function HuesSetupProjector({ setup, players }: { setup: HerdSetupView; players: PublicPlayer[] }) {
  const st = setup.settings as Record<string, unknown>;
  const owner = byId(players).get(setup.owner);
  const sec = (v: unknown) => (v === 'noLimit' ? 'No limit' : `${v}s`);
  const n = players.length;
  const rot = Number(st.rotations ?? 1);
  const rows: [string, string, string[]][] = [
    ['Cue-giver rotations', `${rot} (${rot * n} turns)`, ['rotations']],
    ['Colour pick time', sec(st.pickSeconds), ['pickSeconds']],
    ['Placement time (each)', sec(st.placeSeconds), ['placeSeconds']],
    ['Skip second cue', st.allowSkip ? 'Allowed' : 'Off', ['allowSkip']],
    ['Scoreboard', scoreboardLabel(st.scoreboardEvery), ['scoreboardEvery']],
    ['Show example', st.showExample ? 'On' : 'Off', ['showExample']],
  ];
  return (
    <div className={s.root}>
      <Balanced className={s.layer} top={84}>
        <div className={s.setupCols}>
          <div className={s.setupLeft}>
            <HuesTitle size={110} />
            <p style={{ margin: 0, fontSize: 30, fontWeight: 700 }}>{n} players · everyone is the cue giver</p>
            <div className={s.setupWho}>
              <Pin player={owner} size={100} />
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
