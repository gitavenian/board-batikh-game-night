'use client';

import { GAME_EVENTS, GAME_DISPLAY_NAMES, isGameKey } from '@board-batikh/shared';
import { useEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/shell/Avatar';
import { Countdown } from './Countdown';
import { HerdPhone } from '@/components/games/herd/HerdPhone';
import { CahPhone } from '@/components/games/cah/CahPhone';
import { MemePhone } from '@/components/games/meme/MemePhone';
import { FishyPhone } from '@/components/games/fishy/FishyPhone';
import { EayPhone } from '@/components/games/eay/EayPhone';
import { QuiplashPhone } from '@/components/games/quiplash/QuiplashPhone';
import { HuesPhone } from '@/components/games/hues/HuesPhone';
import { WavelengthPhone } from '@/components/games/wavelength/WavelengthPhone';
import { TimerChip, useTimerLeft } from './Timer';
import type { GameScreenView, OverlayPlayer, PlayerEngine } from './types';
import { formatClock } from './useServerClock';
import styles from './game.module.css';

export type Emit = (event: string, body: unknown) => void;
const pron = (p: OverlayPlayer | null | undefined) => (p?.pronoun === 'she' ? ['she', 'comes', 'waits', 'jumps'] : p?.pronoun === 'he' ? ['he', 'comes', 'waits', 'jumps'] : ['they', 'come', 'wait', 'jump']);

/** Locks a button after a tap until the server's next view arrives (no double sends, no stale actions). */
export function useOnce(seq: number) {
  const [sentAt, setSentAt] = useState<number | null>(null);
  const busy = sentAt !== null && sentAt === seq;
  return { busy, mark: () => setSentAt(seq) };
}

export function PauseBanner({ view, receivedAt, onResume }: { view: GameScreenView<PlayerEngine>; receivedAt: number; onResume: () => void }) {
  const { ms } = useTimerLeft(view.timer, receivedAt);
  const overlay = view.overlay;
  if (overlay.kind !== 'paused') return null;
  const canResume = !!view.game?.engine?.canResume;
  const [title, sub] =
    overlay.reason === 'crashRecovery'
      ? ['We’re back!', 'Paused right where we left off']
      : overlay.reason === 'contentExhausted'
        ? ['Out of cards', 'Waiting for the laptop (skip round or end game)']
        : ['Paused', `Keep going${ms !== null ? ` · ${formatClock(ms)} left` : ''}`];
  return (
    <div className={styles.phoneBanner} role="status">
      <div>
        <p className={styles.bannerTitle}>{title}</p>
        <p className={styles.bannerSub}>{sub}</p>
      </div>
      {canResume ? (
        <button type="button" className={styles.resume} onClick={onResume}>
          Resume ▶
        </button>
      ) : null}
    </div>
  );
}

function DisconnectChoices({ view, emit }: { view: GameScreenView<PlayerEngine>; emit: Emit }) {
  const overlay = view.overlay;
  const { busy, mark } = useOnce(view.seq);
  if (overlay.kind !== 'disconnected') return null;
  const who = view.game?.overlayPlayer ?? null;
  const name = who?.name ?? 'A player';
  const [p, comes, waits, jumps] = pron(who);
  const can = !!view.game?.engine?.canChooseDisconnect && !busy;
  const choose = (choice: 'wait' | 'skip' | 'timeoutRules') => {
    mark();
    emit(GAME_EVENTS.disconnectChoice, { choice });
  };
  return (
    <div className={styles.phoneGame}>
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 8 }}>
        <Avatar name={name} color={who?.color ?? '#B9C2D9'} photoUrl={who?.photoUrl ?? null} size={96} outline={3} muted />
      </div>
      <h1 className={styles.bannerTitle} style={{ textAlign: 'center', fontSize: 34 }}>
        {name} lost connection
      </h1>
      {overlay.roleHolder ? <p className={styles.bannerSub} style={{ textAlign: 'center', fontSize: 15 }}>{name} held a key role. If you continue, it passes to the next player.</p> : null}
      {view.game?.engine?.canChooseDisconnect ? (
        <>
          <p className={styles.bannerSub} style={{ textAlign: 'center' }}>
            First tap wins · the choice shows on the big screen
          </p>
          <button type="button" className={styles.choiceButton} style={{ background: '#38D17A' }} disabled={!can} onClick={() => choose('wait')}>
            <b>Wait for {name}</b>
            <span>Game stays paused until {p}&apos;s back</span>
          </button>
          <button type="button" className={styles.choiceButton} style={{ background: '#FFC94A' }} disabled={!can} onClick={() => choose('skip')}>
            <b>Continue — skip {name}</b>
            <span>
              If {p} {comes} back, {p} {waits} for the next game
            </span>
          </button>
          <button type="button" className={styles.choiceButton} style={{ background: '#8CC8FF' }} disabled={!can} onClick={() => choose('timeoutRules')}>
            <b>Continue — timeout rules</b>
            <span>
              If {p} {comes} back, {p} {jumps} right back in
            </span>
          </button>
        </>
      ) : (
        <p className={styles.bannerSub} style={{ textAlign: 'center' }}>
          The other phones choose how to go on.
        </p>
      )}
    </div>
  );
}

/** Synthetic shared-controls TEST game (phone) — only in the synthetic test environment. */
function SyntheticPhone({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const engine = view.game!.engine!;
  const g = view.game?.game as { stage: string; round: number; isJudge: boolean; target: number } | null;
  const paused = view.overlay.kind === 'paused';
  const counting = view.overlay.kind === 'countdown';
  const phaseId = engine.phaseId;
  // engine: Edit moves the answer back to a draft and marks the player as editing (not submitted)
  const editingNow = engine.editing;
  const writing = g?.stage === 'write' && !g.isJudge && !engine.submitted;
  const initial = typeof engine.yourDraft === 'string' ? engine.yourDraft : typeof engine.yourSubmission === 'string' ? engine.yourSubmission : '';
  const [text, setText] = useState(initial);
  const [phaseSeen, setPhaseSeen] = useState(phaseId);
  if (phaseSeen !== phaseId) {
    setPhaseSeen(phaseId);
    setText(initial);
  }
  const { busy, mark } = useOnce(view.seq);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (draftTimer.current && clearTimeout(draftTimer.current)), []);
  const { ms } = useTimerLeft(view.timer, receivedAt);
  if (!g) return null;
  const send = (event: string, body: Record<string, unknown>) => {
    mark();
    emit(event, { ...body, phaseId });
  };
  const onType = (v: string) => {
    setText(v);
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => emit(GAME_EVENTS.draft, { payload: v, phaseId }), 600); // drafts are kept, also while paused
  };
  return (
    <div className={styles.phoneCard}>
      <p style={{ color: '#8CC8FF', fontWeight: 900, letterSpacing: '0.08em', fontSize: 12 }}>TEST · SHARED CONTROLS</p>
      <h2>{g.stage === 'intro' ? 'Ready?' : g.stage === 'write' ? `Round ${g.round}` : `Round ${g.round} — answers on the big screen`}</h2>
      {g.stage === 'intro' ? <p>{g.isJudge ? 'You start: tap Begin.' : 'Waiting for the judge to begin.'}</p> : null}
      {g.stage === 'write' && g.isJudge ? <p>You are the judge this round — the others are writing.</p> : null}
      {writing ? (
        <>
          <textarea className={styles.textarea} value={text} maxLength={80} aria-label="Your answer" onChange={(e) => onType(e.target.value)} />
          <button type="button" className={styles.resume} disabled={busy || paused || counting || !text.trim() || ms === 0} onClick={() => send(GAME_EVENTS.submit, { payload: text.trim() })}>
            {paused ? 'Submit after resume' : editingNow ? 'Submit again' : 'Submit'}
          </button>
        </>
      ) : null}
      {g.stage === 'write' && !g.isJudge && engine.submitted ? (
        <>
          <p>Submitted ✓ “{String(engine.yourSubmission ?? '')}”</p>
          {engine.canEdit ? (
            <button type="button" className={styles.smallButton} disabled={busy} onClick={() => send(GAME_EVENTS.edit, {})}>
              Edit my answer
            </button>
          ) : null}
        </>
      ) : null}
      <div className={styles.smallRow}>
        {engine.canNext ? (
          <button type="button" className={styles.smallButton} disabled={busy} onClick={() => send(g.stage === 'intro' ? GAME_EVENTS.begin : GAME_EVENTS.next, {})}>
            {g.stage === 'intro' ? 'Begin ▶' : 'Next ▶'}
          </button>
        ) : null}
        {view.timer.kind === 'running' || view.timer.kind === 'paused' ? (
          view.timer.canAddTime ? (
            <button type="button" className={styles.smallButton} disabled={busy} onClick={() => send(GAME_EVENTS.addTime, {})}>
              +30 s
            </button>
          ) : null
        ) : null}
        {g.stage !== 'intro' && !paused ? (
          <button type="button" className={styles.smallButton} disabled={busy} onClick={() => send(GAME_EVENTS.gameAction, { action: { type: 'simulateExhaustion' } })}>
            Test: run out of cards
          </button>
        ) : null}
      </div>
    </div>
  );
}

function PhoneWinner({ view, emit }: { view: GameScreenView<PlayerEngine>; emit: Emit }) {
  const f = view.game?.engine?.finished;
  const { busy, mark } = useOnce(view.seq);
  if (!f) return null;
  const winners = view.players.filter((p) => f.winners.includes(p.id));
  return (
    <div className={styles.phoneGame} style={{ alignItems: 'center', textAlign: 'center' }}>
      <h1 className={styles.bannerTitle} style={{ fontSize: 44, marginTop: 24 }}>
        {f.cancelled ? 'Game cancelled' : winners.length > 1 ? 'Shared win!' : 'Winner!'}
      </h1>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center' }}>
        {winners.map((p) => (
          <div key={p.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
            <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={110} outline={4} />
            <b style={{ color: '#fff', fontSize: 20 }}>{p.name}</b>
          </div>
        ))}
      </div>
      <button
        type="button"
        className={styles.resume}
        style={{ marginTop: 'auto', width: '100%' }}
        disabled={busy}
        onClick={() => {
          mark();
          emit(GAME_EVENTS.backToMenu, {});
        }}
      >
        Back to menu
      </button>
    </div>
  );
}

/**
 * Phone during a game — the shared parts (ux-ui.md): snowy pause banner on top (game stays usable,
 * Submit waits for Resume), full-screen disconnect choices (first tap wins), 3…2…1, timer, +30 s,
 * Edit after submit, Next, winner + Back to menu. A real game's own screen comes with its milestone.
 */
export function PhoneGame({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const gameKey = view.game?.gameKey ?? '';
  const name = isGameKey(gameKey) ? GAME_DISPLAY_NAMES[gameKey] : 'Game';
  if (view.overlay.kind === 'disconnected' && view.screen !== 'winner') return <DisconnectChoices view={view} emit={emit} />;
  if (gameKey === 'herd' && view.game?.game) return <HerdPhone view={view} receivedAt={receivedAt} emit={emit} />;
  if (gameKey === 'cah' && view.game?.game) return <CahPhone view={view} receivedAt={receivedAt} emit={emit} />;
  if (gameKey === 'meme' && view.game?.game) return <MemePhone view={view} receivedAt={receivedAt} emit={emit} />;
  if (gameKey === 'fishy' && view.game?.game) return <FishyPhone view={view} receivedAt={receivedAt} emit={emit} />;
  if (gameKey === 'eay' && view.game?.game) return <EayPhone view={view} receivedAt={receivedAt} emit={emit} />;
  if (gameKey === 'quiplash' && view.game?.game) return <QuiplashPhone view={view} receivedAt={receivedAt} emit={emit} />;
  if (gameKey === 'wavelength' && (view.game?.game as { wavelength?: boolean } | undefined)?.wavelength) return <WavelengthPhone view={view} receivedAt={receivedAt} emit={emit} />;
  if (gameKey === 'hues' && (view.game?.game as { hues?: boolean } | undefined)?.hues) return <HuesPhone view={view} receivedAt={receivedAt} emit={emit} />;
  if (view.screen === 'winner') return <PhoneWinner view={view} emit={emit} />;
  return (
    <div className={styles.phoneGame}>
      <PauseBanner view={view} receivedAt={receivedAt} onResume={() => emit(GAME_EVENTS.resume, {})} />
      <div className={styles.phoneTop}>
        <b style={{ color: '#fff', fontSize: 17 }}>{view.game?.test ? 'Test game' : name}</b>
        <TimerChip timer={view.timer} receivedAt={receivedAt} />
      </div>
      {view.game?.test ? (
        <SyntheticPhone view={view} receivedAt={receivedAt} emit={emit} />
      ) : (
        <div className={styles.phoneCard}>
          <h2>{name}</h2>
          <p>This game&apos;s phone screen comes with its own milestone.</p>
        </div>
      )}
      {view.overlay.kind === 'countdown' ? <Countdown endsAt={view.overlay.endsAt} serverNow={view.overlay.serverNow} receivedAt={receivedAt} size="phone" /> : null}
    </div>
  );
}
