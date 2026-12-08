'use client';

import { HOST_EVENTS, SERVER_EVENTS, type PublicPlayer, type RejectedPayload } from '@board-batikh/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { NightScene } from '@/components/shell/NightScene';
import { ProjectorStage } from '@/components/shell/ProjectorStage';
import { hostSession, hostSignIn } from '@/lib/host-api';
import { serverUrl } from '@/lib/server-url';
import type { PendingApproval } from './ApprovalBar';
import { CancelTonight } from './CancelTonight';
import { HostSignIn } from './HostSignIn';
import { HostStatus } from './HostStatus';
import { Lobby, type LobbyState } from './Lobby';
import { StartNight } from './StartNight';

/** What the server's `hostView` says about tonight (public night state + host-only pending approvals). */
interface HostView {
  night: { nightId: string; isTest: boolean; ending: boolean } | null;
  pending: PendingApproval[];
  /** LAN testing: the phones' address for the QR code (null → this page's own address). */
  joinUrl?: string | null;
  /** The admin player's English name (Start test night caption), null when none / ambiguous. */
  adminName?: string | null;
}

/** The projector's public `view` (menu / lobby part used in this milestone). */
interface ProjectorView {
  seq: number;
  screen: string;
  players: PublicPlayer[];
  game?: { lobby?: LobbyState };
}

type Screen = { kind: 'checking' } | { kind: 'unreachable' } | { kind: 'signIn' } | { kind: 'connecting' } | { kind: 'start' } | { kind: 'lobby'; isTest: boolean };

/**
 * /host — the laptop / projector. Server-authoritative: this page only reflects the server's
 * `hostView` (night + approvals) and public projector `view`, and sends commands.
 * Milestone 1: sign-in → Start night → lobby (QR, who's here, approvals, Back = cancel tonight).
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
  const socketRef = useRef<Socket | null>(null);

  const connect = useCallback(() => {
    socketRef.current?.disconnect();
    setScreen({ kind: 'connecting' });
    const socket = io(`${serverUrl()}/host`, { path: '/socket.io', transports: ['websocket'], withCredentials: true, reconnectionDelayMax: 4000 });
    socketRef.current = socket;
    socket.on('connect', () => socket.emit(HOST_EVENTS.hostHello, {}));
    socket.on(SERVER_EVENTS.hostView, (view: HostView) => {
      setBusy(null);
      setApproving(null);
      setPending(view.pending ?? []);
      if (view.joinUrl) setJoinUrl(view.joinUrl);
      setAdminName(view.adminName ?? null);
      if (view.night && !view.night.ending) {
        setScreen({ kind: 'lobby', isTest: view.night.isTest });
      } else {
        setScreen({ kind: 'start' });
        setProjector(null);
        setCancel({ open: false, busy: false, error: null });
      }
    });
    socket.on(SERVER_EVENTS.view, (view: ProjectorView) => {
      setProjector((current) => (current && current.seq > view.seq ? current : view));
    });
    socket.on(SERVER_EVENTS.rejected, (r: RejectedPayload) => {
      if (r.event === HOST_EVENTS.cancelNight) {
        setCancel({ open: true, busy: false, error: r.message === 'conflict' ? 'A game was already played tonight — use End night instead.' : 'Tonight could not be cancelled. Try again.' });
      } else if (r.event === HOST_EVENTS.approvePlayer || r.event === HOST_EVENTS.rejectPlayer) {
        setApproving(null);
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

  return (
    <ProjectorStage background={<NightScene />}>
      {screen.kind === 'signIn' ? <HostSignIn key="signIn" onSubmit={signIn} /> : null}
      {screen.kind === 'start' ? <StartNight key="start" busy={busy} error={startError} adminName={adminName} onStart={start} /> : null}
      {screen.kind === 'lobby' ? (
        <>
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
          />
          {cancel.open ? (
            <CancelTonight
              isTest={screen.isTest}
              joined={projector?.players.length ?? 0}
              busy={cancel.busy}
              error={cancel.error}
              onKeep={() => setCancel({ open: false, busy: false, error: null })}
              onConfirm={cancelTonight}
            />
          ) : null}
        </>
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
