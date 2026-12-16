'use client';

import type { PublicPlayer, TimerView } from '@board-batikh/shared';
import type { CSSProperties, ReactNode } from 'react';
import { RecapPager } from '@/components/game/RecapPager';
import { useTimerLeft } from '@/components/game/Timer';
import { formatClock } from '@/components/game/useServerClock';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { CaptionBack, CaptionCard, Easel, MemePhoto, MemeText, MemeWindow } from './MemeArt';
import type { MemeCaptionView, MemeProjectorView } from './types';
import { Balanced } from '@/components/game/Balanced';
import { scoreboardLabel } from '@/components/game/ChoiceSetting';
import { ScoreCheckPanel } from '@/components/game/ScoreCheck';
import s from './meme.module.css';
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
        <path d="M12 9v4l2 2M9 2h6" />
      </svg>
      {ms === null ? 'No limit' : formatClock(ms)}
    </div>
  );
}

function JudgeTag({ players, judge }: { players: PublicPlayer[]; judge: string }) {
  const p = byId(players).get(judge);
  return (
    <div className={s.judgeTag}>
      {p ? <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={74} outline={4} /> : null}
      <span>
        judge.exe
        <small>{p?.name ?? ''}</small>
      </span>
    </div>
  );
}

/** Face-down / flipped caption (projector flip mirrors the judge's phone). */
function FlipCaption({ c, index, focus, size }: { c: MemeCaptionView; index: number; focus: boolean; size: 'medium' | 'small' }) {
  return (
    <div className={`${s.flipCard} ${focus ? s.focusCard : ''}`} style={{ animationDelay: `${index * 80}ms` } as CSSProperties}>
      <div className={`${s.flipInner} ${c.flipped ? s.isFlipped : ''}`}>
        <div className={s.flipBack}>
          <CaptionBack size={size} />
        </div>
        <div className={s.flipFace}>
          <CaptionCard text={c.text ?? ''} dir={c.dir} size={size} style={{ height: '100%' }} />
        </div>
      </div>
    </div>
  );
}

export function MemeProjector({ view, players, engine, timer, receivedAt, stickerUrl }: { view: MemeProjectorView; players: PublicPlayer[]; engine: { submitted: string[]; editing: string[]; finished: { winners: string[]; cancelled: boolean } | null }; timer: TimerView; receivedAt: number; stickerUrl: string | null }) {
  const map = byId(players);
  const judge = map.get(view.judge);
  const judgeName = nameOf(players, view.judge);
  let body: ReactNode = null;

  if (engine.finished) body = <Winner view={view} players={players} finished={engine.finished} stickerUrl={stickerUrl} />;
  else if (view.stage === 'intro') body = <Intro view={view} players={players} />;
  else if (view.stage === 'choosing' || view.stage === 'uploading') {
    body = (
      <MemeWindow title="photos.exe" className={s.choosingWin}>
        <div className={s.photoPile} aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={s.pileFrame} style={{ transform: `translate(${-i * 14}px, ${i * 10}px) rotate(${6 - i * 3}deg)`, zIndex: 4 - i }}>
              {i === 0 ? '?' : ''}
            </span>
          ))}
        </div>
        <div className={s.choosingLine}>
          {judge ? <Avatar name={judge.name} color={judge.color} photoUrl={judge.photoUrl} size={90} outline={4} /> : null}
          <span>{view.stage === 'uploading' ? `${judgeName} is uploading a photo…` : `${judgeName} is choosing a photo…`}</span>
        </div>
        <div className={s.loading} aria-hidden="true">
          <i />
        </div>
        {view.stage === 'uploading' ? <TimerPill timer={timer} receivedAt={receivedAt} /> : null}
      </MemeWindow>
    );
  } else if (view.photoLost && (view.stage === 'playing' || view.stage === 'reading')) {
    body = (
      <MemeWindow title="photo_lost.txt" className={s.lostWin}>
        <h2 className={s.pinkHead}>The uploaded photo was lost</h2>
        <p className={s.windowText}>The game restarted, and uploads are never saved. {judgeName} re-uploads the same photo — or starts this round again with another photo. Scores are kept.</p>
      </MemeWindow>
    );
  } else if (view.stage === 'playing') {
    const answering = view.players.filter((id) => id !== view.judge);
    const done = engine.submitted.filter((id) => answering.includes(id));
    body = (
      <>
        <JudgeTag players={players} judge={view.judge} />
        <TimerPill timer={timer} receivedAt={receivedAt} />
        <Easel url={view.photo?.photoUrl} width={820} className={s.bigEasel} note="Photo" />
        <div className={s.playRow}>
          <p>
            pick a caption on your phone · {done.length} / {answering.length} in
          </p>
          <div className={s.avatars}>
            {answering.map((id) => {
              const p = map.get(id);
              if (!p) return null;
              return (
                <span key={id} className={s.avatarWrap}>
                  <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={62} outline={4} muted={!done.includes(id) || !p.connected} />
                  {done.includes(id) ? <span className={s.tick}>✓</span> : null}
                  {engine.editing.includes(id) ? <span className={s.editing}>editing</span> : null}
                </span>
              );
            })}
          </div>
        </div>
      </>
    );
  } else if (view.stage === 'reading') {
    const n = view.captions.length;
    const size: 'medium' | 'small' = n > 6 ? 'small' : 'medium';
    const cols = n > 6 ? 4 : n > 4 ? 3 : Math.max(2, Math.min(n, 4));
    const shown = view.focus !== null ? view.captions[view.focus] : undefined;
    const flipped = view.captions.filter((c) => c.flipped).length;
    body = (
      <>
        <Easel url={view.photo?.photoUrl} width={700} className={s.readEasel} note="Photo">
          {shown?.flipped && shown.text ? <MemeText key={view.focus} text={shown.text} dir={shown.dir} /> : null}
        </Easel>
        <div className={s.readHead}>
          {judge ? <Avatar name={judge.name} color={judge.color} photoUrl={judge.photoUrl} size={62} outline={4} /> : null}
          {judgeName} is reading · {flipped} of {n} flipped
        </div>
        <div className={s.readGrid} style={{ gridTemplateColumns: `repeat(${cols}, auto)` }}>
          {view.captions.map((c, i) => (
            <FlipCaption key={i} c={c} index={i} focus={view.focus === i} size={size} />
          ))}
        </div>
      </>
    );
  } else if (view.stage === 'result') {
    const win = view.captions.find((c) => c.winner);
    const winner = map.get(view.roundWinner ?? '');
    const others = view.captions.filter((c) => !c.winner);
    body = (
      <>
        {winner ? (
          <div className={s.resultWho}>
            <Avatar name={winner.name} color={winner.color} photoUrl={winner.photoUrl} size={120} outline={5} />
            <b>{winner.name} +1</b>
            <span>{view.final ? 'wins the final round' : 'judges next'}</span>
            <span>
              {view.scores?.[winner.id] ?? 0} point{(view.scores?.[winner.id] ?? 0) === 1 ? '' : 's'}
            </span>
          </div>
        ) : null}
        <div className={s.resultMeme}>
          <Easel url={view.photo?.photoUrl} width={900} className={s.winnerFrame} note="Photo">
            {win?.text ? <MemeText text={win.text} dir={win.dir} /> : null}
          </Easel>
        </div>
        <p className={s.nextHint}>
          {judgeName} taps
          <br />
          Next ▶
        </p>
        <div className={s.strip}>
          {others.map((c, i) => {
            const p = map.get(c.author ?? '');
            return (
              <div key={i} className={s.stripCard} style={{ animationDelay: `${300 + i * 80}ms` }}>
                {p ? <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={44} outline={3} /> : null}
                <span dir={c.dir ?? 'auto'}>
                  {c.text}
                  <small>{p?.name ?? ''}</small>
                </span>
              </div>
            );
          })}
        </div>
      </>
    );
  } else if (view.stage === 'scoreboard') {
    const scores = view.scores ?? {};
    const order = [...view.players].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
    body = (
      <>
        <MemeWindow title="leaderboard.exe" dark className={s.boardWin}>
          <div className={s.board}>
            {order.map((id) => {
              const p = map.get(id);
              if (!p) return null;
              const v = scores[id] ?? 0;
              return (
                <div key={id} className={s.boardRow}>
                  <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={56} outline={3} />
                  <span className={s.boardName}>{p.name}</span>
                  <span className={s.bar}>
                    <i style={{ width: `${Math.min(100, (v / Math.max(1, view.settings.target)) * 100)}%` }} />
                  </span>
                  <b>
                    {v} / {view.settings.target}
                  </b>
                </div>
              );
            })}
          </div>
        </MemeWindow>
        <p className={s.boardFoot}>
          first to {view.settings.target} · next judge: {nameOf(players, view.nextJudge)} · {judgeName} taps Next ▶
        </p>
      </>
    );
  }

  return (
    <div className={s.root}>
      <Balanced className={s.layer} key={`${view.stage}:${view.round}:${engine.finished ? 'end' : ''}`}>
        {body}
      </Balanced>
      {view.scoreCheck && !engine.finished ? <ScoreCheckPanel players={players} standings={view.scoreCheck} /> : null}
    </div>
  );
}

function Intro({ view, players }: { view: MemeProjectorView; players: PublicPlayer[] }) {
  const judge = byId(players).get(view.judge);
  return (
    <>
      <MemeWindow title="README.txt" className={s.readmeWin}>
        <h1 className={s.pinkTitle}>What Do You Meme</h1>
        <ol className={s.rules}>
          <li>The judge picks a photo (or uploads one).</li>
          <li>Everyone plays their funniest caption from their phone{view.settings.writeMode === 'slot' ? ' — or writes their own' : ''}.</li>
          <li>The captions land face down. The judge flips them one by one and picks the best meme — nobody knows who wrote what.</li>
          <li>
            The winning caption gets a point and its player judges next. <b>First to {view.settings.target} wins.</b>
          </li>
        </ol>
        <div className={s.firstJudge}>
          {judge ? <Avatar name={judge.name} color={judge.color} photoUrl={judge.photoUrl} size={70} outline={4} /> : null}
          {judge?.name ?? 'Someone'} is the first judge
        </div>
      </MemeWindow>
      {view.settings.showExample ? (
        <MemeWindow title="example_round.gif" dark className={s.exampleWin}>
          <div className={s.exampleRow}>
            <Easel url={view.example?.photoUrl ?? null} width={300} note="a photo" />
            <CaptionCard text="When the group chat goes silent after your voice note" size="small" style={{ transform: 'rotate(-3deg)' }} />
            <CaptionCard text="POV: you said “one game” at 11pm" size="small" style={{ transform: 'rotate(2deg)' }} />
          </div>
          <p className={s.exampleNote}>photo on the easel → captions flip → best meme wins</p>
        </MemeWindow>
      ) : null}
      <p className={s.hint}>{judge?.name ?? 'The first judge'} taps Begin ▶ on their phone</p>
    </>
  );
}

function Winner({ view, players, finished, stickerUrl }: { view: MemeProjectorView; players: PublicPlayer[]; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null }) {
  const map = byId(players);
  const scores = view.finalScores ?? {};
  const w = finished.winners.map((id) => map.get(id)).filter(Boolean) as PublicPlayer[];
  const sticker = photoSrc(stickerUrl);
  const wins = finished.cancelled ? [] : w.flatMap((p) => view.wins[p.id] ?? []);
  const name = w.map((p) => p.name).join(' & ');
  // SYS-UI-04: shared winners' names wrap and fit (from 96 px, readable minimum) instead of one shrinking line
  const nameRef = useFitHeadline<HTMLHeadingElement>(w.length > 1, name, 380, 96);
  if (finished.cancelled || !w.length) {
    return (
      <>
        <MemeWindow title="game_over.txt" className={s.lostWin}>
          <h2 className={s.pinkHead}>{finished.cancelled ? 'Game cancelled' : 'Game over'}</h2>
          <p className={s.windowText}>No winner this time.</p>
        </MemeWindow>
        <p className={s.backLine}>any phone: Back to menu</p>
      </>
    );
  }
  return (
    <>
      <div className={s.winnerHead}>
        <WinnerRow
          winners={w}
          sizes={[230, 180, 136, 100]}
          maxWidth={700}
          itemClassName={s.winnerAvatar}
          stickerClassName={s.winnerSticker}
          sticker={sticker}
          stickerAlt="What Do You Meme sticker"
          renderAvatar={(p, size) => <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={size} outline={size > 160 ? 8 : 5} />}
        />
        <div>
          <p className={s.exeLabel}>winner.exe</p>
          <h1 ref={nameRef} className={s.winnerName} style={w.length > 1 ? { whiteSpace: 'normal', overflowWrap: 'anywhere' } : { fontSize: Math.min(170, Math.floor(1500 / Math.max(name.length, 5))) }}>
            {name}
          </h1>
          <p className={s.winnerSub}>{scores[w[0]!.id] ?? 0} points · certified meme lord</p>
        </div>
      </div>
      <p className={s.backLine} style={{ top: 120, bottom: 'auto' }}>
        any phone: Back to menu
      </p>
      {wins.length ? (
        <>
          <p className={s.winsLabel}>Every meme {w.length > 1 ? 'they' : w[0]!.name} won</p>
          <RecapPager
            items={wins}
            perPage={3}
            className={s.winsRow}
            pagerClassName={s.winsPager}
            noun="Memes"
            render={(page, offset) =>
              page.map((win, j) => (
                <div key={win.id} className={s.wonMeme} style={{ animationDelay: `${(offset ? 0 : 1600) + j * 100}ms`, transform: `rotate(${(offset + j) % 2 ? 1.6 : -1.6}deg)` }}>
                  {/* owner 2026-12-10: uploads stay in memory until the game is left; one lost in a restart shows a placeholder */}
                  <MemePhoto url={win.photo?.photoUrl ?? null} alt="A winning meme photo" note={win.uploaded ? 'uploaded photo · not available' : 'photo'} />
                  <CaptionCard text={win.caption.text} dir={win.caption.dir} size="small" className={s.wonCaption} />
                </div>
              ))
            }
          />
        </>
      ) : null}
    </>
  );
}

/** Projector · Meme setup (settings.exe + chat.exe "… is setting up" + game.exe loading bar). */
export function MemeSetupProjector({ setup, players }: { setup: HerdSetupView; players: PublicPlayer[] }) {
  const st = setup.settings as Record<string, unknown>;
  const owner = byId(players).get(setup.owner);
  const chosen = new Set((setup.packs ?? []).map((p) => p.pack));
  const opts = setup.packOptions as (HerdSetupView['packOptions'][number] & { kind?: string })[];
  const short = (n: string) => n.replace(/^What Do You Meme - /, '').replace(/^Photos - /, '').replace(/^English - /, '').replace(/ - All tones$/, '');
  const captionPacks = opts.filter((p) => p.kind !== 'photos' && chosen.has(p.id)).map((p) => short(p.name));
  const photoPacks = opts.filter((p) => p.kind === 'photos' && chosen.has(p.id)).map((p) => short(p.name));
  const changed = setup.justChanged;
  const secs = (v: unknown) => (v === 'noLimit' ? '∞ No limit' : `${v}s`);
  const rows: [string, string, string[]][] = [
    ['Caption packs', captionPacks.join(' · ') || 'None', ['packs']],
    ['Photo packs', photoPacks.join(' · ') || 'None (upload only)', ['packs']],
    ['Points to win', String(st.target), ['target']],
    ['Hand size', String(st.handSize), ['handSize']],
    ['Pick timer', secs(st.pickSeconds), ['pickSeconds']],
    ['Upload timer', secs(st.uploadSeconds), ['uploadSeconds']],
    ['Swap hand', st.swapHand ? `On · ${st.swaps} swap${st.swaps === 1 ? '' : 's'}` : 'Off', ['swapHand', 'swaps']],
    ['Write your own', st.writeMode === 'blanks' ? `${st.blankCards} blank cards in the deck` : 'Always-on slot', ['writeMode', 'blankCards']],
    ['Photo options', String(st.options), ['options']],
    ['Show example', st.showExample ? 'On' : 'Off', ['showExample']],
    ['Edit after submit', setup.allowEdits ? 'On' : 'Off', ['allowEdits']],
    ['Scoreboard', scoreboardLabel(st.scoreboardEvery), ['scoreboardEvery']],
  ];
  return (
    <div className={s.root}>
      <Balanced className={s.layer}>
        <MemeWindow title="chat.exe" className={s.chatWin}>
          <div className={s.chatRow}>
            {owner ? <Avatar name={owner.name} color={owner.color} photoUrl={owner.photoUrl} size={96} outline={4} /> : null}
            <div>
              <b className={s.pinkHead} style={{ margin: 0 }}>
                {owner?.name ?? 'Someone'} is setting up…
              </b>
              <span className={s.typing}>typing_</span>
            </div>
          </div>
        </MemeWindow>
        <MemeWindow title="game.exe" className={s.gameWin}>
          <span className={s.nowLoading}>now loading</span>
          <b className={s.pinkTitle} style={{ fontSize: 66 }}>
            What Do You Meme
          </b>
          <div className={s.loading} aria-hidden="true">
            <i />
          </div>
        </MemeWindow>
        <div className={s.setupAvatars}>
          {players.map((p) => (
            <Avatar key={p.id} name={p.name} color={p.color} photoUrl={p.photoUrl} size={54} outline={3} muted={!p.connected} />
          ))}
        </div>
        <MemeWindow title="settings.exe" className={s.settingsWin}>
          {rows.map(([label, value, keys]) => {
            const on = !!changed && keys.includes(changed);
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
        </MemeWindow>
      </Balanced>
    </div>
  );
}
