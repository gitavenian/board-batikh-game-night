'use client';

import type { PublicPlayer, TimerView } from '@board-batikh/shared';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { BALANCE_BAND, Balanced } from '@/components/game/Balanced';
import { useTimerLeft } from '@/components/game/Timer';
import { formatClock } from '@/components/game/useServerClock';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { Dial, Ends, TeamPanel, WAVE, WaveTitle } from './WaveArt';
import type { WaveProjectorView } from './types';
import { useFinalHold } from './useFinalHold';
import s from './wave.module.css';

type Engine = { submitted: string[]; editing: string[]; finished: { winners: string[]; cancelled: boolean } | null };
const byId = (players: PublicPlayer[]) => new Map(players.map((p) => [p.id, p]));
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : 'Someone');
/** Safe area above the 72 px stripe band (+ its border and breathing room), owner WL-UI-02/03 2026-12-14. */
const WL_SAFE_BOTTOM = 116;
/**
 * P1-4 (2026-12-14): with the longest texts (Arabic clue, spectrum ends and team names) the board grew taller than
 * the safe band; <Balanced> then top-aligns it and the bottom result line ran under the Next pill and the stripes.
 * Measure the board against the band (top → `gap` above the footer hint) and scale it down from its top with the
 * CSS `scale` property (independent of <Balanced>'s `translate`); never below 70 %. Short texts are unchanged.
 * A board taller than 90 % of the stage is left in place by <Balanced> (it treats it as a full-stage layer), so it
 * would stay at y = 0, inside a TV's overscan: then FitRow starts it at the band top itself (2026-12-15).
 */
function FitRow({ children, fitKey }: { children: ReactNode; fitKey: unknown }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const run = () => {
      if (!alive) return;
      el.style.scale = '';
      el.style.top = '';
      const hint = el.parentElement?.querySelector<HTMLElement>(`:scope > .${s.hint}`);
      const bandBottom = hint && hint.offsetHeight ? hint.offsetTop - BALANCE_BAND.gap : 1080 - WL_SAFE_BOTTOM;
      const room = bandBottom - BALANCE_BAND.top;
      if (el.offsetHeight > room + 1) {
        el.style.transformOrigin = 'top center';
        el.style.scale = String(Math.max(0.7, room / el.offsetHeight).toFixed(3));
        if (el.offsetHeight >= 1080 * 0.9) el.style.top = `${BALANCE_BAND.top}px`;
      }
    };
    run();
    void document.fonts?.ready.then(run);
    return () => {
      alive = false;
    };
  }, [fitKey]);
  return (
    <div ref={ref} className={s.row}>
      {children}
    </div>
  );
}

/** The starry cover's resting angle per turn: a NON-secret seed (turn number) — never derived from the target. */
const coverAngleOf = (turn: number) => (turn * 137) % 360;
const ZONE_NAME: Record<number, string> = { 4: 'Blue zone', 3: 'Orange zone', 2: 'Yellow zone', 0: 'Outside' };

function TimerPill({ timer, receivedAt }: { timer: TimerView; receivedAt: number }) {
  const { ms } = useTimerLeft(timer, receivedAt);
  if (timer.kind === 'none') return null;
  return <span className={s.timer}>⏱ {ms === null ? 'No limit' : formatClock(ms)}</span>;
}

/**
 * Wavelength · projector (boards screens/wave/*): dial + spectrum in the middle, one team panel on each side with its
 * score always visible. Never receives the target before the reveal, the warm-up needles before their reveal, or
 * the mirror-round clues / needles before theirs (server views).
 */
export function WavelengthProjector({ view, players, engine, timer, receivedAt, stickerUrl }: { view: WaveProjectorView; players: PublicPlayer[]; engine: Engine; timer: TimerView; receivedAt: number; stickerUrl: string | null }) {
  const map = byId(players);
  // WL-RESULT-01: the last scored turn stays on screen (completed board + points) before the winner celebration
  const finalHold = useFinalHold(!!engine.finished && !engine.finished.cancelled && view.stage === 'result', `t${view.turn}`, (view.settings.finalHold ?? 6) * 1000);
  if (engine.finished && !finalHold) {
    return (
      <div className={s.root}>
        <Balanced className={s.layer} bottom={WL_SAFE_BOTTOM}>
          <Winner view={view} players={players} finished={engine.finished} stickerUrl={stickerUrl} />
        </Balanced>
      </div>
    );
  }
  if (view.stage === 'intro') {
    return (
      <div className={s.root}>
        <Balanced className={s.layer} bottom={WL_SAFE_BOTTOM}>
          <Intro view={view} players={players} />
        </Balanced>
      </div>
    );
  }
  const actName = view.teams[view.active]?.name ?? '';
  const othName = view.teams[view.active === 0 ? 1 : 0]?.name ?? '';
  const psy = nameOf(players, view.psychic);
  let head: ReactNode = null;
  const angle = coverAngleOf(view.turn);
  let dial: ReactNode = <Dial width={860} cover="closed" coverAngle={angle} />;
  let ends: ReactNode = view.spectrum ? <Ends left={view.spectrum.left} right={view.spectrum.right} dir={view.spectrum.dir} width={860} /> : null;
  let say: ReactNode = null;
  const status: [ReactNode, ReactNode] = [null, null];
  const inTurn = !['warmup', 'warmReveal', 'mirrorIntro', 'mirrorClue', 'mirrorDial', 'mirrorReveal'].includes(view.stage);
  switch (view.stage) {
    case 'warmup': {
      const w = view.warm!;
      head = (
        <>
          <span className={s.clueCard}>Clue: “{w.clue}”</span>
          <TimerPill timer={timer} receivedAt={receivedAt} />
        </>
      );
      ends = <Ends left={w.left} right={w.right} dir={w.dir} width={860} />;
      say = (
        <>
          Warm-up · no talking · set your needle on your phone ·{' '}
          {view.players.map((id) => (
            <span key={id} style={{ opacity: engine.submitted.includes(id) ? 1 : 0.35 }}>
              <Avatar name={map.get(id)?.name ?? '?'} color={map.get(id)?.color ?? '#888'} photoUrl={map.get(id)?.photoUrl} size={44} outline={3} />
            </span>
          ))}
        </>
      );
      break;
    }
    case 'warmReveal': {
      const w = view.warm!;
      const fp = w.firstPsychics ?? [null, null];
      head = <span className={s.clueCard}>Clue: “{w.clue}”</span>;
      ends = <Ends left={w.left} right={w.right} dir={w.dir} width={860} />;
      dial = <Dial width={860} cover="open" target={w.target} pins={Object.entries(w.picks ?? {}).map(([id, pos]) => ({ pos, player: map.get(id), hi: id === w.closest }))} />;
      say = (
        <span>
          {w.coin ? 'Exact tie — coin flip! ' : ''}
          {nameOf(players, w.closest)} was closest · <b>{view.teams[w.starterTeam ?? 0]?.name}</b> starts with {nameOf(players, fp[w.starterTeam ?? 0])} as psychic · {view.teams[w.starterTeam === 0 ? 1 : 0]?.name}’s first psychic: {nameOf(players, fp[w.starterTeam === 0 ? 1 : 0])}
        </span>
      );
      break;
    }
    case 'choosing':
    case 'writing':
      say = <>{psy} is {view.stage === 'writing' ? 'writing a spectrum' : 'choosing a spectrum'}…</>;
      status[view.active] = `${psy} is the psychic`;
      break;
    case 'spin':
      // WL-MOTION-02: stationary until the psychic taps Spin; turns until Stop (then the clue stage settles it)
      dial = <Dial width={860} cover="closed" spinning={!!view.spinning} coverAngle={angle} />;
      say = <>{psy} is spinning…</>;
      status[view.active] = `${psy} is the psychic`;
      break;
    case 'clue':
      head = <TimerPill timer={timer} receivedAt={receivedAt} />;
      dial = <Dial width={860} cover="closed" settle coverAngle={angle} />; // Spin tapped → slows down + settles
      say = <>Listen to {psy}’s clue</>;
      status[view.active] = `${psy} is thinking`;
      status[view.active === 0 ? 1 : 0] = 'Get ready for ← / →';
      break;
    case 'dial':
      head = <TimerPill timer={timer} receivedAt={receivedAt} />;
      dial = <Dial width={860} cover="closed" needle={view.needle} coverAngle={angle} />;
      say = view.holder ? (
        <>
          <Avatar name={nameOf(players, view.holder)} color={map.get(view.holder)?.color ?? '#888'} photoUrl={map.get(view.holder)?.photoUrl} size={48} outline={3} />
          {nameOf(players, view.holder)} has the dial · {actName}, talk it out!
        </>
      ) : (
        <>{actName}: who holds the dial? (first tap on a phone)</>
      );
      status[view.active] = view.holder ? `${nameOf(players, view.holder)} is turning` : 'Claim the dial';
      status[view.active === 0 ? 1 : 0] = 'Watching… ← / → next';
      break;
    case 'leftright':
      dial = <Dial width={860} cover="closed" needle={view.needle} coverAngle={angle} />;
      say = <>{othName}: left or right? (one tap on a phone)</>;
      status[view.active === 0 ? 1 : 0] = 'Left or right?';
      break;
    case 'awaitReveal':
      dial = <Dial width={860} cover="closed" needle={view.needle} coverAngle={angle} />;
      say = (
        <>
          {view.side ? `${nameOf(players, view.side.by)} picked ${view.side.side === 'left' ? 'Left ←' : 'Right →'} · ` : ''}Waiting for {psy} to reveal…
        </>
      );
      break;
    case 'result': {
      const pts = view.points ?? [0, 0];
      dial = <Dial width={860} cover="open" target={view.target} needle={view.needle} />;
      say = (
        <span className={s.pills}>
          <span className={s.pill} style={{ background: WAVE.team[view.active] }}>
            {actName} +{pts[view.active]} · {ZONE_NAME[view.zone ?? 0]}
          </span>
          {view.side ? (
            <span className={s.pill} style={{ background: WAVE.team[view.active === 0 ? 1 : 0] }}>
              {othName} +{pts[view.active === 0 ? 1 : 0]} {pts[view.active === 0 ? 1 : 0] ? '✓' : '✗'}
            </span>
          ) : null}
        </span>
      );
      break;
    }
    case 'mirrorIntro':
    case 'mirrorClue':
    case 'mirrorDial':
    case 'mirrorReveal': {
      const m = view.mirror!;
      ends = <Ends left={m.spectrum.left} right={m.spectrum.right} dir={m.spectrum.dir} width={860} />;
      head = <span className={s.clueCard}>TIE · MIRROR ROUND</span>;
      if (view.stage === 'mirrorIntro') say = <>Each team: tap to be your psychic (first tap)</>;
      if (view.stage === 'mirrorClue') {
        head = (
          <>
            <span className={s.clueCard}>TIE · MIRROR ROUND</span>
            <TimerPill timer={timer} receivedAt={receivedAt} />
          </>
        );
        say = <>Psychics are writing…</>;
      }
      if (view.stage === 'mirrorDial') {
        head = (
          <>
            <span className={s.clueCard}>TIE · MIRROR ROUND</span>
            <TimerPill timer={timer} receivedAt={receivedAt} />
          </>
        );
        say = (
          <>
            {view.teams.map((t, i) => (
              <span key={t.key}>
                {m.locked[i] ? '✓' : '…'} {t.name} {m.locked[i] ? 'locked' : 'setting'}
                {i === 0 ? ' · ' : ''}
              </span>
            ))}
          </>
        );
      }
      if (view.stage === 'mirrorReveal') {
        dial = <Dial width={860} cover="open" target={m.target} mirror={(m.needles ?? [50, 50]).map((pos, i) => ({ pos, color: WAVE.team[i as 0 | 1], label: view.teams[i]?.name ?? '' }))} />;
        say = (
          <>
            {m.coin ? 'Exact tie — coin flip! ' : ''}
            {view.teams[m.winner ?? 0]?.name} is closer!
          </>
        );
        status[0] = m.clues?.[0] ? `Clue: “${m.clues[0]}”` : null;
        status[1] = m.clues?.[1] ? `Clue: “${m.clues[1]}”` : null;
      }
      break;
    }
  }
  return (
    <div className={s.root}>
      <Balanced className={s.layer} bottom={WL_SAFE_BOTTOM}>
        <FitRow fitKey={view}>
          {view.teams.map((t, i) =>
            i === 0 ? (
              <TeamPanel key={t.key} team={t} index={0} score={t.score ?? 0} target={view.settings.target} players={players} psychic={inTurn && view.active === 0 ? view.psychic : (view.mirror?.psychics[0] ?? null)} holder={inTurn && view.active === 0 ? view.holder : (view.mirror?.holders[0] ?? null)} active={inTurn && view.active === 0} status={status[0]} />
            ) : null,
          )}
          <div className={s.centre}>
            <div className={s.headRow}>{head}</div>
            {dial}
            {ends}
            {say ? <p className={s.say}>{say}</p> : null}
          </div>
          {view.teams.map((t, i) =>
            i === 1 ? (
              <TeamPanel key={t.key} team={t} index={1} score={t.score ?? 0} target={view.settings.target} players={players} psychic={inTurn && view.active === 1 ? view.psychic : (view.mirror?.psychics[1] ?? null)} holder={inTurn && view.active === 1 ? view.holder : (view.mirror?.holders[1] ?? null)} active={inTurn && view.active === 1} status={status[1]} />
            ) : null,
          )}
        </FitRow>
        {view.stage === 'result' ? <p className={s.hint}>{finalHold ? 'Final turn! The winner is coming up…' : `${psy} taps Next on their phone`}</p> : view.stage === 'warmReveal' ? <p className={s.hint}>{nameOf(players, view.warm?.firstPsychics?.[view.warm.starterTeam ?? 0])} taps Next ▶</p> : view.stage === 'mirrorReveal' ? <p className={s.hint}>Any phone: Next ▶</p> : null}
      </Balanced>
    </div>
  );
}

function Intro({ view, players }: { view: WaveProjectorView; players: PublicPlayer[] }) {
  const rules = [
    'Warm-up: everyone sets a needle for one clue — the closest player’s team starts.',
    'The psychic picks a spectrum, spins, and secretly sees the target.',
    'They say a clue out loud; their team turns the dial together.',
    view.settings.bonus ? 'The other team guesses: is the target left or right of the needle? (+1)' : 'Then the psychic reveals the target.',
    `Blue 4 · orange 3 · yellow 2. First team to ${view.settings.target} wins.`,
  ];
  return (
    <>
      <div className={s.stack}>
        <WaveTitle size={110} />
        <div className={s.introCols}>
          <ol className={s.rules}>
            {rules.map((r, i) => (
              <li key={i}>
                <span className={s.ruleNum}>{i + 1}</span>
                <span>{r}</span>
              </li>
            ))}
          </ol>
          {view.settings.showExample ? (
            <div className={s.example}>
              EXAMPLE
              <Dial width={520} cover="open" target={62} needle={63.5} />
              <span>Needle in the blue zone → +4</span>
            </div>
          ) : null}
        </div>
        <div className={s.pills}>
          {view.teams.map((t, i) => (
            <span key={t.key} className={s.pill} style={{ background: WAVE.team[i as 0 | 1], animationDelay: '0ms' }}>
              {t.name} · {t.members.map((id) => players.find((p) => p.id === id)?.name ?? '').join(', ')}
            </span>
          ))}
        </div>
      </div>
      <p className={s.hint}>Any phone: Begin ▶</p>
    </>
  );
}

function Winner({ view, players, finished, stickerUrl }: { view: WaveProjectorView; players: PublicPlayer[]; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null }) {
  const map = byId(players);
  const sticker = photoSrc(stickerUrl);
  const wt = view.teams.findIndex((t) => finished.winners.some((w) => t.members.includes(w)));
  const scores = view.finalScores ?? {};
  if (finished.cancelled || wt < 0) {
    return (
      <div className={s.stack}>
        <h1 className={s.winnerName}>{finished.cancelled ? 'Game cancelled' : 'Game over'}</h1>
      </div>
    );
  }
  const loser = view.teams[wt === 0 ? 1 : 0]!;
  return (
    <>
      <div className={s.stack}>
        <div className={s.winner}>
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
          {sticker ? <img className={s.winnerSticker} src={sticker} alt="Wavelength sticker" /> : null}
          <h1 className={s.winnerName}>Team {view.teams[wt]!.name} wins Wavelength!</h1>
          <p className={s.losers}>
            {scores[view.teams[wt]!.key] ?? 0} – {scores[loser.key] ?? 0}
          </p>
          <div className={s.winnerMembers}>
            {finished.winners.map((id) => {
              const p = map.get(id);
              return p ? (
                <span key={id} className={s.winnerMember} data-winner-tile={id}>
                  <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={110} outline={5} />
                  {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
                  {sticker ? <img className={s.memberSticker} src={sticker} alt="" data-winner-sticker={id} /> : null}
                  {p.name}
                </span>
              ) : null;
            })}
          </div>
          <p className={s.losers}>
            {loser.name}: {loser.members.map((id) => map.get(id)?.name ?? '').join(', ')}
          </p>
        </div>
      </div>
      <p className={s.hint}>Any phone: Back to menu</p>
    </>
  );
}

/** Projector · setup: title + "{name} is setting up…" + both team boxes + settings. */
export function WavelengthSetupProjector({ setup, players }: { setup: HerdSetupView; players: PublicPlayer[] }) {
  const st = setup.settings as Record<string, unknown>;
  const map = byId(players);
  const teams = (setup as { teams?: { name: string; members: string[] }[] | null }).teams ?? [];
  const owner = map.get(setup.owner);
  const sec = (v: unknown) => (v === 'noLimit' ? 'No limit' : `${v}s`);
  const rows: [string, string, string[]][] = [
    ['Target score', String(st.target), ['target']],
    ['Psychic thinking', sec(st.thinkSeconds), ['thinkSeconds']],
    ['Dial', sec(st.dialSeconds), ['dialSeconds']],
    ['Warm-up', sec(st.warmupSeconds), ['warmupSeconds']],
    ['Write your own', sec(st.writeSeconds), ['writeSeconds']],
    ['Mirror-round clue', sec(st.mirrorClueSeconds), ['mirrorClueSeconds']],
    ['Spectrum options', String(st.options), ['options']],
    ['Final board', `${st.finalHold ?? 6}s`, ['finalHold']],
    ['Left / right bonus', st.bonus ? 'On' : 'Off', ['bonus']],
    ['Show example', st.showExample ? 'On' : 'Off', ['showExample']],
  ];
  return (
    <div className={s.root}>
      <Balanced className={s.layer} bottom={WL_SAFE_BOTTOM}>
        <div className={s.stack}>
          <WaveTitle size={96} />
          <p className={s.say}>
            {owner ? <Avatar name={owner.name} color={owner.color} photoUrl={owner.photoUrl} size={64} outline={4} /> : null}
            {owner?.name ?? 'Someone'} is setting up · teams are made on {owner?.name ?? 'their'}’s phone
          </p>
          <div className={s.setupCols}>
            <div className={s.setupTeams}>
              {[0, 1].map((i) => (
                <div key={i} className={s.setupTeam} style={{ boxShadow: `0 0 0 6px ${WAVE.ring[i as 0 | 1]}, 0 10px 0 ${WAVE.ink}` }}>
                  <span className={s.teamPill} style={{ ['--team' as string]: WAVE.team[i as 0 | 1] } as React.CSSProperties}>
                    {teams[i]?.name?.trim() || `Team ${i + 1} (name it on the phone)`}
                  </span>
                  {(teams[i]?.members ?? []).map((id) => {
                    const p = map.get(id);
                    return p ? (
                      <span key={id} className={s.setupChip}>
                        <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={44} outline={2} />
                        {p.name}
                      </span>
                    ) : null;
                  })}
                </div>
              ))}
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
        </div>
      </Balanced>
    </div>
  );
}
