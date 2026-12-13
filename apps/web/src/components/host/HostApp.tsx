'use client';

import { HOST_EVENTS, SERVER_EVENTS, type PublicPlayer, type RejectedPayload } from '@board-batikh/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { ThemedBackground, themedGame } from '@/components/games/themes';
import { useLastDefined, usePresence } from '@/components/shell/usePresence';
import { ProjectorStage } from '@/components/shell/ProjectorStage';
import { hostSession, hostSignIn, hostSignOut } from '@/lib/host-api';
import type { MenuGameView, ScoreboardView } from '@/lib/view-types';
import { ProjectorGame } from '@/components/game/ProjectorGame';
import type { GameScreenView, ProjectorEngine } from '@/components/game/types';
import { EndNightConfirm } from '@/components/ending/EndNightConfirm';
import { EndNightShow } from '@/components/ending/EndNightShow';
import type { NightSummary } from '@/components/ending/types';
import { serverUrl } from '@/lib/server-url';
import { ApprovalBar, CompactApprovalBar, type PendingApproval } from './ApprovalBar';
import { CancelTonight } from './CancelTonight';
import { ConnectionCheck, type ConnectionReport } from './ConnectionCheck';
import { HostSignIn } from './HostSignIn';
import { HostStatus } from './HostStatus';
import { Lobby } from './Lobby';
import { Menu } from './Menu';
import { RecoveryNotice, type RecoveryNoticeView } from './RecoveryNotice';
import { HerdSetupProjector } from '@/components/games/herd/HerdProjector';
import { CahSetupProjector } from '@/components/games/cah/CahProjector';
import { MemeSetupProjector } from '@/components/games/meme/MemeProjector';
import { FishySetupProjector } from '@/components/games/fishy/FishyProjector';
import { EaySetupProjector } from '@/components/games/eay/EayProjector';
import { QuiplashSetupProjector } from '@/components/games/quiplash/QuiplashProjector';
import { HuesSetupProjector } from '@/components/games/hues/HuesProjector';
import { WavelengthSetupProjector } from '@/components/games/wavelength/WavelengthProjector';
import type { HerdSetupView } from '@/components/games/herd/types';
import { Scoreboard } from './Scoreboard';
import { SettingsDrawer, type DrawerTab } from './SettingsDrawer';
import { StartNight } from './StartNight';

/** What the server's `hostView` says about tonight (public night state + host-only pending approvals). */
interface HostView {
  night: { nightId: string; isTest: boolean; ending: boolean } | null;
  pending: PendingApproval[];
  /** LAN testing: the phones' address for the QR code (null → this page's own address). */
  joinUrl?: string | null;
  /** The admin player's English name (Start test night caption), null when none / ambiguous. */
  adminName?: string | null;
  /** ⚙️ Night: the night-wide "allow edits after submit" default. */
  allowEdits?: boolean;
  /** After End night: the summary for the projector (until a new night starts). */
  summary?: NightSummary;
  /** P2-5: a saved game could not be restored after a server restart (laptop only; plain words). */
  recovery?: RecoveryNoticeView;
}

/** The projector's public `view` (menu / lobby part used in this milestone). */
interface ProjectorView {
  seq: number;
  screen: string;
  players: PublicPlayer[];
  game?: MenuGameView & GameScreenView<ProjectorEngine>['game'];
  timer?: GameScreenView<ProjectorEngine>['timer'];
  overlay?: GameScreenView<ProjectorEngine>['overlay'];
}

type Screen = { kind: 'checking' } | { kind: 'unreachable' } | { kind: 'signIn' } | { kind: 'connecting' } | { kind: 'start' } | { kind: 'lobby'; isTest: boolean };

/**
 * /host — the laptop / projector. Server-authoritative: this page only reflects the server's
 * `hostView` (night + approvals) and public projector `view`, and sends commands.
 * Milestone 1: sign-in → Start night → lobby (QR, who's here, approvals, Back = cancel tonight).
 * Milestone 2: shared game menu, lobby scoreboard, ⚙️ settings drawer, connection check, sign out.
 */
export function HostApp() {
  const [screen, setScreen] = useState<Screen>({ kind: 'checking' });
  const [busy, setBusy] = useState<'real' | 'test' | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingApproval[]>([]);
  const [approving, setApproving] = useState<string | null>(null);
  const [projector, setProjector] = useState<ProjectorView | null>(null);
  const [cancel, setCancel] = useState<{ open: boolean; busy: boolean; error: string | null }>({ open: false, busy: false, error: null });
  const [joinUrl, setJoinUrl] = useState('');
  const [adminName, setAdminName] = useState<string | null>(null);
  const [allowEdits, setAllowEdits] = useState(false);
  const [summary, setSummary] = useState<NightSummary | null>(null);
  const [summaryDone, setSummaryDone] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<RecoveryNoticeView | null>(null);
  const [endNight, setEndNight] = useState<{ open: boolean; busy: boolean }>({ open: false, busy: false });
  const [receivedAt, setReceivedAt] = useState(0);
  const [drawer, setDrawer] = useState<{ open: boolean; tab: DrawerTab }>({ open: false, tab: 'players' });
  const [checkScreen, setCheck] = useState<{ open: boolean; report: ConnectionReport | null }>({ open: false, report: null });
  const socketRef = useRef<Socket | null>(null);

  const connect = useCallback(() => {
    socketRef.current?.disconnect();
    setScreen({ kind: 'connecting' });
    const socket = io(`${serverUrl()}/host`, { path: '/socket.io', transports: ['websocket'], withCredentials: true, reconnectionDelayMax: 4000 });
    socketRef.current = socket;
    // A (re)connection may reach a restarted server whose view numbers start again: accept its next view.
    let fresh = true;
    socket.on('connect', () => {
      fresh = true;
      socket.emit(HOST_EVENTS.hostHello, {});
    });
    socket.on(SERVER_EVENTS.hostView, (view: HostView) => {
      setBusy(null);
      setApproving(null);
      setPending(view.pending ?? []);
      if (view.joinUrl) setJoinUrl(view.joinUrl);
      setAdminName(view.adminName ?? null);
      setAllowEdits(!!view.allowEdits);
      setSummary(view.summary ?? null);
      setRecovery(view.recovery ?? null);
      if (view.night && !view.night.ending) {
        setScreen({ kind: 'lobby', isTest: view.night.isTest });
      } else {
        setScreen({ kind: 'start' });
        setProjector(null);
        setCancel({ open: false, busy: false, error: null });
        setDrawer((d) => ({ ...d, open: false }));
        setCheck({ open: false, report: null });
        setEndNight({ open: false, busy: false });
      }
    });
    socket.on(SERVER_EVENTS.connectionReport, (report: ConnectionReport) => setCheck((c) => (c.open ? { ...c, report } : c)));
    socket.on(SERVER_EVENTS.view, (view: ProjectorView) => {
      const accept = fresh;
      fresh = false;
      setProjector((current) => (!accept && current && current.seq > view.seq ? current : view));
      setReceivedAt(Date.now());
    });
    socket.on(SERVER_EVENTS.rejected, (r: RejectedPayload) => {
      if (r.event === HOST_EVENTS.cancelNight) {
        setCancel({ open: true, busy: false, error: r.message === 'conflict' ? 'A game was already played tonight — use End night instead.' : 'Tonight could not be cancelled. Try again.' });
      } else if (r.event === HOST_EVENTS.approvePlayer || r.event === HOST_EVENTS.rejectPlayer) {
        setApproving(null);
      } else if (r.event === HOST_EVENTS.endNight) {
        setEndNight({ open: true, busy: false });
      } else if (r.event === HOST_EVENTS.openNight) {
        setBusy(null);
        setStartError(r.message === 'alreadyOpen' ? null : 'The night could not be started. Try again.');
      }
    });
    // Signed out / session expired / not the laptop: back to sign-in.
    socket.on(SERVER_EVENTS.removed, () => {
      socket.disconnect();
      setScreen({ kind: 'signIn' });
    });
    socket.on('connect_error', (err) => {
      if (err.message === 'unauthorized') {
        socket.disconnect();
        setScreen({ kind: 'signIn' });
      } else if (!socket.active) {
        setScreen({ kind: 'unreachable' });
      }
    });
  }, []);

  /** Applies the server's answer to "is this laptop signed in?". */
  const applySession = useCallback(
    (session: Awaited<ReturnType<typeof hostSession>>) => {
      if (!session.ok) setScreen({ kind: 'unreachable' });
      else if (!session.authenticated) setScreen({ kind: 'signIn' });
      else connect();
    },
    [connect],
  );
  const check = useCallback(() => hostSession().then(applySession), [applySession]);

  useEffect(() => {
    let cancelled = false;
    void hostSession().then((session) => {
      if (cancelled) return;
      setJoinUrl((current) => current || `${window.location.origin}/play`);
      applySession(session);
    });
    return () => {
      cancelled = true;
      socketRef.current?.disconnect();
    };
  }, [applySession]);

  async function signIn(passphrase: string) {
    const error = await hostSignIn(passphrase);
    if (!error) connect();
    return error;
  }

  function emit(event: string, body: unknown): boolean {
    const socket = socketRef.current;
    if (!socket?.connected) return false;
    socket.emit(event, body);
    return true;
  }

  function start(isTest: boolean) {
    setStartError(null);
    if (!emit(HOST_EVENTS.openNight, { isTest })) return setStartError('Not connected to the game server.');
    setBusy(isTest ? 'test' : 'real');
  }

  function decide(requestId: string, approve: boolean) {
    if (emit(approve ? HOST_EVENTS.approvePlayer : HOST_EVENTS.rejectPlayer, { requestId })) setApproving(requestId);
  }

  function cancelTonight() {
    if (!emit(HOST_EVENTS.cancelNight, {})) return setCancel((c) => ({ ...c, error: 'Not connected to the game server.' }));
    setCancel({ open: true, busy: true, error: null });
  }

  const lobby = projector?.game?.lobby ?? { ready: false, missing: [], notJoinedYet: 0 };
  const gameRunning = projector?.screen === 'game';
  // exits animate before unmounting (owner review 2026-12-08)
  const drawerPresence = usePresence(drawer.open);
  const endNightPresence = usePresence(endNight.open, 200);
  const inGame = projector?.screen === 'game' || projector?.screen === 'winner';
  const cancelPresence = usePresence(cancel.open, 200);
  const checkPresence = usePresence(checkScreen.open, 200);
  const board = projector?.game?.scoreboard ?? null;
  const lastBoard = useLastDefined<ScoreboardView>(board);
  const boardPresence = usePresence(!!board);
  const measure = useCallback(() => {
    socketRef.current?.emit(HOST_EVENTS.connectionCheck, {});
  }, []);

  function openSettings(tab: DrawerTab = 'players') {
    // ux-ui.md: opening ⚙️ during a game auto-pauses it ("Settings open · game waits").
    if (gameRunning) emit(HOST_EVENTS.pause, { reason: 'settingsOpen' });
    setDrawer({ open: true, tab });
  }

  async function signOut() {
    setDrawer((d) => ({ ...d, open: false }));
    await hostSignOut();
    socketRef.current?.disconnect();
    setScreen({ kind: 'signIn' });
  }

  const setupInfo = projector?.screen === 'setup' ? ((projector as unknown as { game?: { setup?: HerdSetupView | null } }).game?.setup ?? null) : null;
  const herdSetup = setupInfo?.game === 'herd' ? setupInfo : null;
  const cahSetup = setupInfo?.game === 'cah' ? setupInfo : null;
  const memeSetup = setupInfo?.game === 'meme' ? setupInfo : null;
  const fishySetup = setupInfo?.game === 'fishy' ? setupInfo : null;
  const eaySetup = setupInfo?.game === 'eay' ? setupInfo : null;
  const quipSetup = setupInfo?.game === 'quiplash' ? setupInfo : null;
  const waveSetup = setupInfo?.game === 'wavelength' ? setupInfo : null;
  const huesSetup = setupInfo?.game === 'hues' && !(lobby.testGames ?? []).includes('hues') ? setupInfo : null;
  return (
    <ProjectorStage background={<ThemedBackground game={screen.kind === 'lobby' ? themedGame(projector) : null} variant="projector" />}>
      {screen.kind === 'signIn' ? <HostSignIn key="signIn" onSubmit={signIn} /> : null}
      {screen.kind === 'start' && summary && summaryDone !== summary.date ? <EndNightShow summary={summary} onNext={(at) => emit(HOST_EVENTS.summaryNext, { at })} onDone={() => { setSummaryDone(summary.date); emit(HOST_EVENTS.dismissSummary, {}); }} /> : null}
      {screen.kind === 'start' && !(summary && summaryDone !== summary.date) ? <StartNight key="start" busy={busy} error={startError} adminName={adminName} onStart={start} /> : null}
      {screen.kind === 'lobby' ? (
        <>
          {inGame && projector ? <ProjectorGame view={projector as unknown as GameScreenView<ProjectorEngine>} receivedAt={receivedAt} joinUrl={joinUrl} onSettings={() => openSettings()} /> : null}
          {!inGame && boardPresence.mounted && lastBoard ? (
            // the scoreboard stands alone over the dimmed scene (Score-*.html); approvals stay reachable
            <Scoreboard board={lastBoard} closing={boardPresence.closing}>
              <ApprovalBar pending={pending} busy={approving} onApprove={(id) => decide(id, true)} onReject={(id) => decide(id, false)} />
            </Scoreboard>
          ) : null}
          {!inGame && !board && herdSetup ? <HerdSetupProjector setup={herdSetup} players={projector?.players ?? []} /> : null}
          {!inGame && !board && cahSetup ? <CahSetupProjector setup={cahSetup} players={projector?.players ?? []} /> : null}
          {!inGame && !board && memeSetup ? <MemeSetupProjector setup={memeSetup} players={projector?.players ?? []} /> : null}
          {!inGame && !board && fishySetup ? <FishySetupProjector setup={fishySetup} players={projector?.players ?? []} /> : null}
          {!inGame && !board && eaySetup ? <EaySetupProjector setup={eaySetup} players={projector?.players ?? []} /> : null}
          {!inGame && !board && quipSetup ? <QuiplashSetupProjector setup={quipSetup} players={projector?.players ?? []} /> : null}
          {!inGame && !board && huesSetup ? <HuesSetupProjector setup={huesSetup} players={projector?.players ?? []} /> : null}
          {!inGame && !board && waveSetup ? <WavelengthSetupProjector setup={waveSetup} players={projector?.players ?? []} /> : null}
          {/* SYS-02 (2026-12-13): join / take-over requests stay reachable during a game's setup and while a game runs (not only in the lobby) */}
          {(inGame || (!board && (herdSetup || cahSetup || memeSetup || fishySetup || eaySetup || quipSetup || huesSetup || waveSetup))) && !drawer.open ? (
            <CompactApprovalBar pending={pending} busy={approving} onApprove={(id) => decide(id, true)} onReject={(id) => decide(id, false)} />
          ) : null}
          {inGame || board || herdSetup || cahSetup || memeSetup || fishySetup || eaySetup || quipSetup || huesSetup || waveSetup ? null : lobby.menuOpen ? (
            <>
              <Menu key="menu" lobby={lobby} joinUrl={joinUrl} onSettings={() => openSettings()} />
              <ApprovalBar pending={pending} busy={approving} onApprove={(id) => decide(id, true)} onReject={(id) => decide(id, false)} />
            </>
          ) : (
            <Lobby
              key="lobby"
              isTest={screen.isTest}
              players={projector?.players ?? []}
              lobby={lobby}
              pending={pending}
              approving={approving}
              joinUrl={joinUrl}
              onApprove={(id) => decide(id, true)}
              onReject={(id) => decide(id, false)}
              onBack={() => setCancel({ open: true, busy: false, error: null })}
              onSettings={() => openSettings()}
              onConnectionCheck={() => setCheck({ open: true, report: null })}
            />
          )}
          {cancelPresence.mounted ? (
            <CancelTonight
              closing={cancelPresence.closing}
              isTest={screen.isTest}
              joined={projector?.players.length ?? 0}
              busy={cancel.busy}
              error={cancel.error}
              onKeep={() => setCancel({ open: false, busy: false, error: null })}
              onConfirm={cancelTonight}
            />
          ) : null}
          {checkPresence.mounted ? <ConnectionCheck closing={checkPresence.closing} players={projector?.players ?? []} report={checkScreen.report} isTest={screen.isTest} joinUrl={joinUrl} onMeasure={measure} onBack={() => setCheck({ open: false, report: null })} /> : null}
          {endNightPresence.mounted ? (
            <EndNightConfirm
              games={projector?.game?.lobby?.gamesTonight ?? 0}
              isTest={screen.isTest}
              busy={endNight.busy}
              closing={endNightPresence.closing}
              onEnd={() => {
                if (emit(HOST_EVENTS.endNight, {})) setEndNight({ open: true, busy: true });
              }}
              onNotYet={() => setEndNight({ open: false, busy: false })}
            />
          ) : null}
          {drawerPresence.mounted ? (
            <SettingsDrawer
              closing={drawerPresence.closing}
              tab={drawer.tab}
              onTab={(tab) => setDrawer({ open: true, tab })}
              players={projector?.players ?? []}
              pending={pending}
              approving={approving}
              isTest={screen.isTest}
              allowEdits={allowEdits}
              gameRunning={gameRunning}
              hostGame={projector?.game?.hostGame ?? null}
              onPause={() => emit(HOST_EVENTS.pause, { reason: 'host' })}
              onSkipRound={() => emit(HOST_EVENTS.skipRound, {})}
              onEndGame={(mode) => emit(HOST_EVENTS.endGame, { mode })}
              onAddTime={(phaseId) => emit(HOST_EVENTS.hostAddTime, { requestId: hostRequestId(), phaseId })}
              onSetTimer={(key, value) => emit(HOST_EVENTS.setTimer, { key, value })}
              onEditScore={(scoreKey, delta) => emit(HOST_EVENTS.editScore, { scoreKey, delta })}
              onEndNight={() => {
                setDrawer((d) => ({ ...d, open: false }));
                setEndNight({ open: true, busy: false });
              }}
              onApprove={(id) => decide(id, true)}
              onReject={(id) => decide(id, false)}
              onKick={(playerId, scope) => emit(HOST_EVENTS.kick, { playerId, scope })}
              onNightSettings={(settings) => emit(HOST_EVENTS.nightSettings, settings)}
              onConnectionCheck={() => {
                setDrawer((d) => ({ ...d, open: false }));
                setCheck({ open: true, report: null });
              }}
              onSignOut={() => void signOut()}
              onClose={() => setDrawer((d) => ({ ...d, open: false }))}
            />
          ) : null}
        </>
      ) : null}
      {recovery && (screen.kind === 'lobby' || screen.kind === 'start') ? (
        <RecoveryNotice
          notice={recovery}
          onDismiss={() => {
            setRecovery(null);
            emit(HOST_EVENTS.dismissRecoveryNotice, {});
          }}
        />
      ) : null}
      {screen.kind === 'unreachable' ? (
        <HostStatus
          key="down"
          kind="unreachable"
          onRetry={() => {
            setScreen({ kind: 'checking' });
            void check();
          }}
        />
      ) : null}
      {screen.kind === 'checking' || screen.kind === 'connecting' ? <HostStatus key="wait" kind="connecting" /> : null}
    </ProjectorStage>
  );
}

/** One id per tap (the server adds time once per id). */
function hostRequestId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
