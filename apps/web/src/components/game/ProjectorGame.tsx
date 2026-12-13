'use client';

import { GAME_DISPLAY_NAMES, isGameKey } from '@board-batikh/shared';
import { Avatar } from '@/components/shell/Avatar';
import { BlobBadge, WobblyPanel } from '@/components/shell/Shapes';
import { StageOverlay } from '@/components/shell/StageOverlay';
import { QrCode } from '@/components/host/QrCard';
import { GearIcon } from '@/components/host/icons';
import { Countdown } from './Countdown';
import { HerdProjector } from '@/components/games/herd/HerdProjector';
import type { HerdProjectorView } from '@/components/games/herd/types';
import { CahProjector } from '@/components/games/cah/CahProjector';
import type { CahProjectorView } from '@/components/games/cah/types';
import { MemeProjector } from '@/components/games/meme/MemeProjector';
import { FishyProjector } from '@/components/games/fishy/FishyProjector';
import type { FishyProjectorView } from '@/components/games/fishy/types';
import { EayProjector } from '@/components/games/eay/EayProjector';
import type { EayProjectorView } from '@/components/games/eay/types';
import { QuiplashProjector } from '@/components/games/quiplash/QuiplashProjector';
import type { QuipProjectorView } from '@/components/games/quiplash/types';
import { HuesProjector } from '@/components/games/hues/HuesProjector';
import type { HuesProjectorView } from '@/components/games/hues/types';
import { WavelengthProjector } from '@/components/games/wavelength/WavelengthProjector';
import type { WaveProjectorView } from '@/components/games/wavelength/types';
import type { MemeProjectorView } from '@/components/games/meme/types';
import { TimerChip, useTimerLeft } from './Timer';
import type { GameScreenView, OverlayPlayer, ProjectorEngine } from './types';
import { formatClock } from './useServerClock';
import styles from './game.module.css';

const he = (p: OverlayPlayer | null | undefined) => (p?.pronoun === 'she' ? 'she' : p?.pronoun === 'he' ? 'he' : 'they');
const comes = (p: OverlayPlayer | null | undefined) => (he(p) === 'they' ? 'come' : 'comes');
const waits = (p: OverlayPlayer | null | undefined) => (he(p) === 'they' ? 'wait' : 'waits');
const jumps = (p: OverlayPlayer | null | undefined) => (he(p) === 'they' ? 'jump' : 'jumps');

/** Synthetic shared-controls TEST game (projector) — only exists in the synthetic test environment. */
function SyntheticProjector({ view }: { view: GameScreenView<ProjectorEngine> }) {
  const g = view.game?.game as { stage: string; round: number; judge: string; target: number; scores: Record<string, number>; answers: { text: string; author: string }[] } | undefined;
  const engine = view.game?.engine;
  if (!g) return null;
  const name = (id: string) => view.players.find((p) => p.id === id)?.name ?? '…';
  return (
    <div className={styles.testStage}>
      <span className={styles.testStamp}>TEST · shared controls</span>
      <h1 className={styles.testTitle}>{g.stage === 'intro' ? 'Ready?' : g.stage === 'write' ? `Round ${g.round} — write something` : `Round ${g.round} — answers`}</h1>
      <p className={styles.testLine}>
        Judge: <b>{name(g.judge)}</b> · first to {g.target}
      </p>
      {g.stage === 'write' ? (
        <div className={styles.testRow}>
          {view.players
            .filter((p) => p.id !== g.judge)
            .map((p) => (
              <span key={p.id} className={styles.testChip} data-done={engine?.submitted.includes(p.id) ? 'yes' : 'no'}>
                {p.name} {engine?.submitted.includes(p.id) ? (engine.editing.includes(p.id) ? '· editing' : '✓') : '…'}
              </span>
            ))}
        </div>
      ) : null}
      {g.stage === 'result' ? (
        <ul className={styles.testAnswers}>
          {g.answers.map((a, i) => (
            <li key={i}>
              “{a.text}” — {name(a.author)}
            </li>
          ))}
          {g.answers.length === 0 ? <li>No answers this round.</li> : null}
        </ul>
      ) : null}
      <div className={styles.testRow}>
        {Object.entries(g.scores).map(([id, s]) => (
          <span key={id} className={styles.testChip}>
            {name(id)}: {s}
          </span>
        ))}
      </div>
    </div>
  );
}

function PausedPanel({ reason, view, receivedAt }: { reason: string; view: GameScreenView<ProjectorEngine>; receivedAt: number }) {
  const { ms } = useTimerLeft(view.timer, receivedAt);
  if (reason === 'crashRecovery') {
    const back = view.players.filter((p) => p.connected).length;
    return (
      <WobblyPanel path="who" fill="#16155E" className={styles.pausePanel}>
        <div className={styles.pauseInner}>
          <h1 className={styles.pauseTitle}>We&apos;re back!</h1>
          <p className={styles.pauseLead}>Paused right where we left off</p>
          <p className={styles.pauseSub}>Same round, same cards, same scores · phones reconnect by themselves</p>
          <div className={styles.chips}>
            <BlobBadge fill="#38D17A" ink="#0E0F24" className={styles.chip}>
              {back} / {view.players.length} phones back
            </BlobBadge>
            <BlobBadge fill="#FFC94A" ink="#0E0F24" className={styles.chip}>
              Resume from any phone
            </BlobBadge>
          </div>
        </div>
      </WobblyPanel>
    );
  }
  if (reason === 'contentExhausted') {
    return (
      <WobblyPanel path="who" fill="#16155E" className={styles.pausePanel}>
        <div className={styles.pauseInner}>
          <h1 className={styles.pauseTitle}>Out of cards</h1>
          <p className={styles.pauseLead}>No round can be dealt with the cards left.</p>
          <p className={styles.pauseSub}>Laptop ⚙️ → Game: Skip round for a fresh card, or End game.</p>
        </div>
      </WobblyPanel>
    );
  }
  return (
    <WobblyPanel path="who" fill="#16155E" className={styles.pausePanel}>
      <div className={styles.pauseInner}>
        <svg className={styles.flake} viewBox="0 0 24 24" fill="none" stroke="#F4F7FF" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
          <path d="M12 2v20M4 7l16 10M20 7L4 17M9 4l3 3 3-3M9 20l3-3 3 3" />
        </svg>
        <h1 className={styles.pauseTitle}>Paused</h1>
        <p className={styles.pauseLead}>{reason === 'settingsOpen' ? 'Settings open · game waits' : 'Resume from any phone'}</p>
        <div className={styles.chips}>
          {ms !== null ? (
            <BlobBadge fill="#FFC94A" ink="#0E0F24" className={styles.chip}>
              {formatClock(ms)} left · kept
            </BlobBadge>
          ) : null}
          <BlobBadge fill="#8CC8FF" ink="#0E0F24" className={styles.chip}>
            Keep typing · submit after resume
          </BlobBadge>
        </div>
      </div>
    </WobblyPanel>
  );
}

function DisconnectPanel({ who, roleHolder, joinUrl }: { who: OverlayPlayer | null; roleHolder: boolean; joinUrl: string }) {
  const name = who?.name ?? 'A player';
  return (
    <>
      <WobblyPanel path="who" fill="#16155E" className={styles.discPanel}>
        <div className={styles.discInner}>
          <div className={styles.discText}>
            <div className={styles.discHead}>
              <Avatar name={name} color={who?.color ?? '#B9C2D9'} photoUrl={who?.photoUrl ?? null} size={150} outline={5} muted />
              <h1 className={styles.discTitle}>{name} lost connection</h1>
            </div>
            <p className={styles.discLine}>{name}: scan the code and tap your avatar to jump back in.</p>
            {roleHolder ? <p className={styles.roleChip}>{name} held a key role → if you continue, it passes to the next player</p> : null}
          </div>
          <div className={styles.discQr}>
            <QrCode value={joinUrl} />
            <span className={styles.discAddress}>{joinUrl.replace(/^https?:\/\//, '').replace(/\/play$/, '')}</span>
          </div>
        </div>
      </WobblyPanel>
      <p className={styles.chooseLine}>Choose on any phone · first tap wins</p>
      <div className={styles.choiceRow}>
        <div className={styles.choice} style={{ background: '#38D17A' }}>
          <b>1 · Wait for {name}</b>
          <span>Game stays paused until {he(who)}&apos;s back</span>
        </div>
        <div className={styles.choice} style={{ background: '#FFC94A' }}>
          <b>2 · Continue — skip {name}</b>
          <span>
            If {he(who)} {comes(who)} back, {he(who)} {waits(who)} for the next game
          </span>
        </div>
        <div className={styles.choice} style={{ background: '#8CC8FF' }}>
          <b>3 · Continue — timeout rules</b>
          <span>
            If {he(who)} {comes(who)} back, {he(who)} {jumps(who)} right back in
          </span>
        </div>
      </div>
    </>
  );
}

function Winner({ view }: { view: GameScreenView<ProjectorEngine> }) {
  const f = view.game?.engine?.finished;
  if (!f) return null;
  const winners = view.players.filter((p) => f.winners.includes(p.id));
  return (
    <div className={styles.winner}>
      <h1 className={styles.bigTitle}>{f.cancelled ? 'Game cancelled' : winners.length > 1 ? 'Shared win!' : 'Winner!'}</h1>
      {f.cancelled ? <p className={styles.pauseLead}>No winner this time.</p> : null}
      <div className={styles.winnerRow}>
        {winners.map((p) => (
          <div key={p.id} className={styles.winnerOne}>
            <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={220} outline={6} />
            <span className={styles.winnerName}>{p.name}</span>
          </div>
        ))}
      </div>
      <p className={styles.backLine}>Back to menu from any phone</p>
    </div>
  );
}

/**
 * Projector during a game (shared parts, ux-ui.md "Pause & disconnect overlays"): the game stays
 * visible behind blurred overlays; timer top-right; 3…2…1; winner. A real game's own screens come
 * with that game's milestone — until then a neutral card (or the synthetic TEST game).
 */
export function ProjectorGame({ view, receivedAt, joinUrl, onSettings }: { view: GameScreenView<ProjectorEngine>; receivedAt: number; joinUrl: string; onSettings: () => void }) {
  const gameKey = view.game?.gameKey ?? '';
  const name = isGameKey(gameKey) ? GAME_DISPLAY_NAMES[gameKey] : 'Game';
  const overlay = view.overlay;
  const winner = view.screen === 'winner';
  const herd = gameKey === 'herd' && view.game?.game ? (view.game.game as HerdProjectorView) : null;
  const cah = gameKey === 'cah' && view.game?.game ? (view.game.game as CahProjectorView) : null;
  const meme = gameKey === 'meme' && view.game?.game ? (view.game.game as MemeProjectorView) : null;
  const fishy = gameKey === 'fishy' && view.game?.game ? (view.game.game as FishyProjectorView) : null;
  const eay = gameKey === 'eay' && view.game?.game ? (view.game.game as EayProjectorView) : null;
  const quip = gameKey === 'quiplash' && view.game?.game ? (view.game.game as QuipProjectorView) : null;
  // the synthetic shared-controls test game borrows the hues key in test environments: only a real Hues view counts
  const wave = gameKey === 'wavelength' && (view.game?.game as { wavelength?: boolean } | undefined)?.wavelength ? (view.game!.game as WaveProjectorView) : null;
  const hues = gameKey === 'hues' && (view.game?.game as { hues?: boolean } | undefined)?.hues ? (view.game!.game as HuesProjectorView) : null;
  const engineInfo = { submitted: view.game?.engine?.submitted ?? [], editing: view.game?.engine?.editing ?? [], finished: view.game?.engine?.finished ?? null };
  const extra = view.game as { stickerUrl?: string | null; introCredit?: string | null } | undefined;
  return (
    <div className={styles.projectorGame}>
      {herd ? (
        <HerdProjector view={herd} players={view.players} engine={{ submitted: view.game?.engine?.submitted ?? [], editing: view.game?.engine?.editing ?? [], finished: view.game?.engine?.finished ?? null }} timer={view.timer} receivedAt={receivedAt} stickerUrl={(view.game as { stickerUrl?: string | null }).stickerUrl ?? null} />
      ) : cah ? (
        <CahProjector view={cah} players={view.players} engine={engineInfo} timer={view.timer} receivedAt={receivedAt} stickerUrl={extra?.stickerUrl ?? null} introCredit={extra?.introCredit ?? null} />
      ) : meme ? (
        <MemeProjector view={meme} players={view.players} engine={engineInfo} timer={view.timer} receivedAt={receivedAt} stickerUrl={extra?.stickerUrl ?? null} />
      ) : fishy ? (
        <FishyProjector view={fishy} players={view.players} engine={engineInfo} timer={view.timer} receivedAt={receivedAt} stickerUrl={extra?.stickerUrl ?? null} />
      ) : eay ? (
        <EayProjector view={eay} players={view.players} engine={engineInfo} timer={view.timer} receivedAt={receivedAt} stickerUrl={extra?.stickerUrl ?? null} />
      ) : quip ? (
        <QuiplashProjector view={quip} players={view.players} engine={engineInfo} timer={view.timer} receivedAt={receivedAt} stickerUrl={extra?.stickerUrl ?? null} />
      ) : wave ? (
        <WavelengthProjector view={wave} players={view.players} engine={engineInfo} timer={view.timer} receivedAt={receivedAt} stickerUrl={extra?.stickerUrl ?? null} />
      ) : hues ? (
        <HuesProjector view={hues} players={view.players} engine={engineInfo} timer={view.timer} receivedAt={receivedAt} stickerUrl={extra?.stickerUrl ?? null} />
      ) : winner ? (
        <Winner view={view} />
      ) : (
        <>
          <div className={styles.gameLayer}>{view.game?.test ? <SyntheticProjector view={view} /> : <div className={styles.placeholder}>{name} — its game screens come with its own milestone.</div>}</div>
          <div className={styles.timerSlot}>
            <TimerChip timer={view.timer} receivedAt={receivedAt} size="projector" />
          </div>
        </>
      )}
      {overlay.kind === 'paused' ? (
        <StageOverlay backdrop="blur">
          <PausedPanel reason={overlay.reason} view={view} receivedAt={receivedAt} />
        </StageOverlay>
      ) : null}
      {overlay.kind === 'disconnected' ? (
        <StageOverlay backdrop="blur">
          <DisconnectPanel who={view.game?.overlayPlayer ?? null} roleHolder={overlay.roleHolder} joinUrl={joinUrl} />
        </StageOverlay>
      ) : null}
      {/* small laptop ⚙️ (decisions.md: "small hidden ⚙️ settings" on /host) in its own top layer, so it stays
          reachable above pause / disconnect / out-of-cards overlays (opening it mid-game auto-pauses) */}
      <StageOverlay backdrop="none" layer={120}>
        <button type="button" className={styles.gear} aria-label="Settings" onClick={onSettings}>
          <GearIcon size={24} />
        </button>
      </StageOverlay>
      {overlay.kind === 'countdown' ? <Countdown endsAt={overlay.endsAt} serverNow={overlay.serverNow} receivedAt={receivedAt} size="projector" /> : null}
    </div>
  );
}
