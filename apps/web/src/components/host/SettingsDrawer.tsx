'use client';

import type { PublicPlayer } from '@board-batikh/shared';
import { useEffect, useRef, useState } from 'react';
import { TimerSetting } from '@/components/game/TimerSetting';
import { Avatar } from '@/components/shell/Avatar';
import { StageOverlay } from '@/components/shell/StageOverlay';
import { useModal } from '@/components/shell/useModal';
import { useLastDefined, usePresence } from '@/components/shell/usePresence';
import { loadSoundPrefs, saveSoundPrefs, SOUND_DEFAULTS, type SoundPrefs } from '@/lib/sound-prefs';
import type { HostGameInfo } from '@/components/game/types';
import { GAME_DISPLAY_NAMES, isGameKey } from '@board-batikh/shared';
import type { PendingApproval } from './ApprovalBar';
import { GearIcon } from './icons';
import styles from './drawer.module.css';

export type DrawerTab = 'game' | 'players' | 'sound' | 'night';
const TABS: { key: DrawerTab; label: string }[] = [
  { key: 'game', label: 'Game' },
  { key: 'players', label: 'Players' },
  { key: 'sound', label: 'Sound' },
  { key: 'night', label: 'Night' },
];

function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`${styles.switch} ${on ? styles.switchOn : ''}`} onClick={() => onChange(!on)}>
      <span className={styles.switchKnob} />
    </button>
  );
}

function ActionCard({ title, line, fill, ink = '#0E0F24', disabled, onClick }: { title: string; line: string; fill: string; ink?: string; disabled?: boolean; onClick?: () => void }) {
  return (
    <button type="button" className={styles.action} style={{ background: fill, color: ink }} disabled={disabled} onClick={onClick}>
      <span className={styles.actionTitle}>{title}</span>
      <span className={styles.actionLine}>{line}</span>
    </button>
  );
}

function KickPopup({ name, gameRunning, closing, onGame, onTonight, onClose }: { name: string; gameRunning: boolean; closing: boolean; onGame: () => void; onTonight: () => void; onClose: () => void }) {
  const ref = useModal<HTMLDivElement>(onClose);
  return (
    <StageOverlay backdrop="dim" closing={closing} onBackdrop={onClose} layer={210}>
      <div ref={ref} className={`${styles.popup} ${closing ? styles.popupClosing : ''}`} role="dialog" aria-modal="true" aria-labelledby="kick-title">
        <h2 id="kick-title" className={styles.popupTitle}>
          Kick {name}?
        </h2>
        <p className={styles.popupLead}>Choose how far.</p>
        <ActionCard title="From this game" line={gameRunning ? 'They can play the next game' : 'Only while a game is running'} fill="#FFC94A" disabled={!gameRunning} onClick={onGame} />
        <ActionCard title="From tonight" line="Back to the join screen" fill="#E8302E" ink="#FFFFFF" onClick={onTonight} />
        <button type="button" className={styles.textButton} onClick={onClose} data-autofocus>
          Cancel
        </button>
      </div>
    </StageOverlay>
  );
}

function EndGamePopup({ leaderText, gameName, canLeader, closing, onLeader, onCancelGame, onClose }: { leaderText: string; gameName: string; canLeader: boolean; closing: boolean; onLeader: () => void; onCancelGame: () => void; onClose: () => void }) {
  const ref = useModal<HTMLDivElement>(onClose);
  return (
    <StageOverlay backdrop="dim" closing={closing} onBackdrop={onClose} layer={210}>
      <div ref={ref} className={`${styles.popup} ${closing ? styles.popupClosing : ''}`} role="dialog" aria-modal="true" aria-labelledby="end-game-title">
        <h2 id="end-game-title" className={styles.popupTitle}>
          End this game?
        </h2>
        <p className={styles.popupLead}>{leaderText}</p>
        <ActionCard title="Leader wins" line={`The leader gets the ${gameName} sticker (tied leaders share the win)`} fill="#38D17A" disabled={!canLeader} onClick={onLeader} />
        <ActionCard title="Cancel game" line="No winner · back to menu" fill="#F4F7FF" onClick={onCancelGame} />
        <button type="button" className={styles.textButton} onClick={onClose} data-autofocus>
          Not yet
        </button>
      </div>
    </StageOverlay>
  );
}

/**
 * Laptop ⚙️ Settings drawer (ux-ui.md; boards screens/settings/Gear-*.html): side drawer from the
 * right with Game · Players · Sound · Night. A modal for the laptop: Escape / ✕ closes it. Controls
 * that need a running game, and End night (Milestone 3), show their unavailable state.
 */
export function SettingsDrawer({
  tab,
  onTab,
  players,
  pending,
  approving,
  isTest,
  allowEdits,
  gameRunning,
  hostGame = null,
  closing = false,
  onPause,
  onSkipRound,
  onEndGame,
  onAddTime,
  onSetTimer,
  onEditScore,
  onEndNight,
  onApprove,
  onReject,
  onKick,
  onNightSettings,
  onConnectionCheck,
  onSignOut,
  onClose,
}: {
  tab: DrawerTab;
  onTab: (t: DrawerTab) => void;
  players: PublicPlayer[];
  pending: PendingApproval[];
  approving: string | null;
  isTest: boolean;
  allowEdits: boolean;
  gameRunning: boolean;
  /** Laptop-only live game facts (scores, target, leaders, pause state). */
  hostGame?: HostGameInfo | null;
  onPause: () => void;
  onSkipRound: () => void;
  onEndGame: (mode: 'leaderWins' | 'cancel') => void;
  /** Live timer editing (owner 2026-12-14): add time to the current timed step / change a duration for the next steps. */
  onAddTime: (phaseId: string) => void;
  onSetTimer: (key: string, value: number | 'noLimit') => void;
  onEditScore: (scoreKey: string, delta: number) => void;
  onEndNight: () => void;
  /** Plays the slide-out to the right before it unmounts. */
  closing?: boolean;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onKick: (playerId: string, scope: 'game' | 'tonight') => void;
  onNightSettings: (s: { isTest?: boolean; allowEdits?: boolean }) => void;
  onConnectionCheck: () => void;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const ref = useModal<HTMLDivElement>(onClose);
  const [kick, setKick] = useState<PublicPlayer | null>(null);
  const lastKick = useLastDefined(kick);
  const kickPresence = usePresence(!!kick);
  const [endGame, setEndGame] = useState(false);
  const endGamePresence = usePresence(endGame);
  const live = gameRunning && hostGame && !hostGame.finished ? hostGame : null;
  // newest timer values including taps still on their way (rapid taps); cleared when the server answers
  const pendingTimers = useRef<Record<string, number | 'noLimit'>>({});
  const timerSignature = live?.manage?.timers.map((x) => `${x.key}=${x.value}`).join('|') ?? '';
  useEffect(() => {
    pendingTimers.current = {};
  }, [timerSignature]);
  const gameName = live && isGameKey(live.gameKey) ? (live.test ? 'Test game' : GAME_DISPLAY_NAMES[live.gameKey]) : '';
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? 'Someone';
  const leaders = live?.leaders ?? [];
  const leaderScore = live ? Math.max(0, ...live.scores.map((r) => r.score)) : 0;
  const leaderText = leaders.length === 0 ? 'Nobody has scored yet — Leader wins is not possible.' : `${leaders.map(nameOf).join(' & ')} ${leaders.length > 1 ? 'lead' : 'leads'} with ${leaderScore} point${leaderScore === 1 ? '' : 's'}.`;
  const scoreOf = (playerId: string) => live?.scores.find((r) => r.members.includes(playerId));
  // Owner 2026-12-13 (QL-15): Quiplash scores are in the hundreds, so its score edit offers steps 1 · 10 · 100 · 1,000
  // (default 100). Every other game keeps ±1.
  const stepped = live?.gameKey === 'quiplash';
  const [stepPick, setStepPick] = useState(100);
  const step = stepped ? stepPick : 1;
  // The drawer only opens in the browser, so this laptop's saved choices can be read right away.
  const [sound, setSound] = useState<SoundPrefs>(() => (typeof window === 'undefined' ? SOUND_DEFAULTS : loadSoundPrefs()));
  const updateSound = (next: SoundPrefs) => {
    setSound(next);
    saveSoundPrefs(next);
  };

  return (
    <StageOverlay backdrop="blur" closing={closing} onBackdrop={onClose} layer={200}>
      <div ref={ref} className={`${styles.drawer} ${closing ? styles.drawerClosing : ''}`} role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header className={styles.head}>
          <GearIcon size={56} color="#F4F7FF" />
          <h2 id="settings-title" className={styles.title}>
            Settings
          </h2>
          <button type="button" className={styles.close} aria-label="Close settings" onClick={onClose}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </header>
        <div className={styles.tabs} role="tablist">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={`${styles.tab} ${tab === t.key ? styles.tabOn : ''}`} onClick={() => onTab(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className={styles.body} role="tabpanel">
          {tab === 'game' ? (
            <>
              <ActionCard
                title={live?.paused ? 'Paused' : 'Pause'}
                line={live?.paused ? (live.paused === 'contentExhausted' ? 'Out of cards · skip round or end game' : 'Resume from any phone') : 'Stops the timer · resume from any phone'}
                fill="#6E9BE0"
                disabled={!live || !!live.paused || live.disconnected}
                onClick={onPause}
              />
              <ActionCard title="Skip round" line="Throw this round away · same role, fresh card" fill="#C9A13B" disabled={!live} onClick={onSkipRound} />
              <ActionCard title="End game" line="Leader wins or cancel" fill="#B3332F" ink="#FFFFFF" disabled={!live} onClick={() => setEndGame(true)} />
              {live?.manage?.canAddTime ? <ActionCard title={`+${live.manage.addTimeSeconds}s now`} line="Adds time to this step only" fill="#38D17A" onClick={() => live.phaseId && onAddTime(live.phaseId)} /> : null}
              {live?.manage && live.manage.timers.length > 0 ? (
                <section className={styles.timers} aria-label="Timers">
                  <p className={styles.timersTitle}>Timers · apply from the next step</p>
                  {live.manage.timers.map((x) => (
                    <TimerSetting
                      key={x.key}
                      label={x.label}
                      value={x.value}
                      min={x.min}
                      max={x.max}
                      step={x.step}
                      fallback={Math.min(x.max, Math.max(x.min, 60))}
                      latest={() => pendingTimers.current[x.key] ?? x.value}
                      onSet={(v) => {
                        if (v === 'noLimit' && !x.allowNoLimit) return;
                        pendingTimers.current[x.key] = v;
                        onSetTimer(x.key, v);
                      }}
                      theme={{ row: styles.timerRow, stepBtn: styles.timerStep, noLimit: styles.timerNoLimit, noLimitOn: styles.timerNoLimitOn }}
                    />
                  ))}
                </section>
              ) : null}
              <p className={styles.note}>{live ? `Now: ${gameName}${live.target ? ` · first to ${live.target}` : ''}` : 'No game is running. These work during a game.'}</p>
            </>
          ) : null}
          {tab === 'players' ? (
            <>
              {pending.map((p) => (
                <div key={p.requestId} className={styles.request}>
                  <Avatar name={p.name} color={p.photoUrl ? p.color : '#D9D9D9'} photoUrl={p.photoUrl} size={52} outline={3} />
                  <span className={styles.requestText}>
                    {p.name}
                    {p.isNew ? ' (new)' : ''} wants to join
                  </span>
                  <button type="button" className={styles.approve} disabled={approving === p.requestId} onClick={() => onApprove(p.requestId)}>
                    Approve
                  </button>
                  <button type="button" className={styles.reject} disabled={approving === p.requestId} onClick={() => onReject(p.requestId)}>
                    Reject
                  </button>
                </div>
              ))}
              {stepped ? (
                <div className={styles.stepRow} role="group" aria-label="Score step">
                  <span>Score step</span>
                  {[1, 10, 100, 1000].map((n) => (
                    <button key={n} type="button" className={`${styles.stepChip} ${stepPick === n ? styles.stepOn : ''}`} aria-pressed={stepPick === n} onClick={() => setStepPick(n)}>
                      {n.toLocaleString('en-US')}
                    </button>
                  ))}
                </div>
              ) : null}
              <ul className={styles.playerList}>
                {players.map((p) => (
                  <li key={p.id} className={styles.playerRow}>
                    <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={48} outline={3} muted={!p.connected} />
                    <span className={styles.playerName}>
                      {p.name}
                      <span className={p.connected ? styles.online : styles.offline}>{p.connected ? 'Connected' : 'Offline'}</span>
                    </span>
                    <span className={styles.score} aria-label={`${p.name}'s score`}>
                      <button type="button" disabled={!scoreOf(p.id)} aria-label={`Lower ${p.name}'s score`} onClick={() => scoreOf(p.id) && onEditScore(scoreOf(p.id)!.scoreKey, -step)}>
                        −
                      </button>
                      <span>{scoreOf(p.id)?.score ?? '—'}</span>
                      <button type="button" disabled={!scoreOf(p.id)} aria-label={`Raise ${p.name}'s score`} onClick={() => scoreOf(p.id) && onEditScore(scoreOf(p.id)!.scoreKey, step)}>
                        +
                      </button>
                    </span>
                    <button type="button" className={styles.kick} onClick={() => setKick(p)}>
                      Kick
                    </button>
                  </li>
                ))}
              </ul>
              {players.length === 0 ? <p className={styles.note}>Nobody has joined yet.</p> : null}
              <p className={styles.note}>{live?.target ? `Reaching ${live.target} ends the game right away.` : 'Scores can be changed during a game.'}</p>
              <button type="button" className={styles.linkButton} onClick={onConnectionCheck}>
                Connection check
              </button>
            </>
          ) : null}
          {tab === 'sound' ? (
            <>
              <div className={styles.setting}>
                <div>
                  <p className={styles.settingTitle}>Music volume</p>
                  <p className={styles.settingLine}>Lobby and menu music</p>
                </div>
                <input className={styles.slider} type="range" min={0} max={100} value={sound.music} aria-label="Music volume" onChange={(e) => updateSound({ ...sound, music: Number(e.target.value) })} style={{ ['--v' as string]: `${sound.music}%` }} />
              </div>
              <div className={styles.setting}>
                <div>
                  <p className={styles.settingTitle}>Sound effects</p>
                  <p className={styles.settingLine}>Reveals, points, winner fanfare</p>
                </div>
                <Switch on={sound.effects} label="Sound effects" onChange={(v) => updateSound({ ...sound, effects: v })} />
              </div>
              <div className={styles.setting}>
                <div>
                  <p className={styles.settingTitle}>Timer beep</p>
                  <p className={styles.settingLine}>Last 10 seconds</p>
                </div>
                <Switch on={sound.beep} label="Timer beep" onChange={(v) => updateSound({ ...sound, beep: v })} />
              </div>
              <p className={styles.note}>Saved on this laptop. The sound files aren&apos;t added yet, so nothing plays for now.</p>
            </>
          ) : null}
          {tab === 'night' ? (
            <>
              <div className={styles.setting}>
                <div>
                  <p className={styles.settingTitle}>Allow edits after submit</p>
                  <p className={styles.settingLine}>Default for every game&apos;s setup</p>
                </div>
                <Switch on={allowEdits} label="Allow edits after submit" onChange={(v) => onNightSettings({ allowEdits: v })} />
              </div>
              <div className={styles.setting}>
                <div>
                  <p className={styles.settingTitle}>Test night</p>
                  <p className={styles.settingLine}>Winners and stickers not saved</p>
                </div>
                <Switch on={isTest} label="Test night" onChange={(v) => onNightSettings({ isTest: v })} />
              </div>
              <ActionCard title="End night" line="Summary + save · asks first" fill="#E8302E" ink="#FFFFFF" onClick={onEndNight} />
              <button type="button" className={styles.linkButton} onClick={onSignOut}>
                Sign out of this laptop
              </button>
            </>
          ) : null}
        </div>
      </div>
      {endGamePresence.mounted ? (
        <EndGamePopup
          leaderText={leaderText}
          gameName={gameName}
          canLeader={leaders.length > 0}
          closing={endGamePresence.closing}
          onLeader={() => {
            if (leaders.length) onEndGame('leaderWins');
            setEndGame(false);
          }}
          onCancelGame={() => {
            onEndGame('cancel');
            setEndGame(false);
          }}
          onClose={() => setEndGame(false)}
        />
      ) : null}
      {kickPresence.mounted && lastKick ? (
        <KickPopup
          name={lastKick.name}
          gameRunning={!!(live && lastKick && scoreOf(lastKick.id))}
          closing={kickPresence.closing}
          onGame={() => {
            if (kick) onKick(kick.id, 'game');
            setKick(null);
          }}
          onTonight={() => {
            if (kick) onKick(kick.id, 'tonight');
            setKick(null);
          }}
          onClose={() => setKick(null)}
        />
      ) : null}
    </StageOverlay>
  );
}
