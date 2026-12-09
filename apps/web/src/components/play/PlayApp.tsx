'use client';

import { GAME_DISPLAY_NAMES, IDENTITY_EVENTS, LOBBY_EVENTS, SERVER_EVENTS, isGameKey, type PublicPlayer, type RejectedPayload } from '@board-batikh/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { deviceToken } from '@/lib/device-token';
import { serverUrl } from '@/lib/server-url';
import { useLastDefined, usePresence } from '@/components/shell/usePresence';
import type { LobbyInfo, ScoreboardView, SetupInfo } from '@/lib/view-types';
import { diag } from './DevDiagnostics';
import { GearButton, PhoneButton, PhoneFrame, Dock, Sheet } from './PhoneParts';
import { PhoneMenu } from './PhoneMenu';
import { PhoneScoreboard } from './PhoneScoreboard';
import { RenameSheet, SettingsSheet, type MyNames } from './PhoneSettings';
import { GameInProgress, JoinList, Moved, NewPlayer, NotOnList, Notice, PhoneLobby, Rejected, TakeOver, Waiting, type HiddenResult, type JoinPlayer, type Who } from './PhoneScreens';

type Identity = { status: 'anonymous' } | { status: 'active' | 'returnOnly'; playerId: string };

interface PhoneView {
  seq: number;
  screen: string;
  players: PublicPlayer[];
  you?: { playerId: string; names?: MyNames };
  game?: {
    join?: { nightOpen: boolean; players?: JoinPlayer[]; gameRunning?: boolean };
    returnOnly?: JoinPlayer | null;
    lobby?: LobbyInfo;
    scoreboard?: ScoreboardView | null;
    setup?: SetupInfo | null;
    engine?: { inGame: boolean };
    gameKey?: string;
  };
}

/** Local flow while not (yet) playing. Everything decisive comes from the server. */
type Flow =
  | { kind: 'list' }
  | { kind: 'notOnList' }
  | { kind: 'newPlayer' }
  | { kind: 'waiting'; requestId: string; reason: string; who: Who }
  | { kind: 'rejected'; who: Who | null }
  | { kind: 'takeover'; playerId: string; who: Who; transfer: boolean }
  | { kind: 'moved'; who: Who | null; playerId: string }
  | { kind: 'removed'; reason: string };

/**
 * /play — a phone. Server-authoritative: the phone shows the `view` the server sends it and sends
 * small commands. Milestone 1: join (pick avatar / not on the list / new player), approvals,
 * take-over and return, phone lobby, game-in-progress, leave tonight. Milestone 2: shared game
 * menu, scoreboard controls, ⚙️ sheet with rename, connection-check probe.
 */
export function PlayApp() {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [view, setView] = useState<PhoneView | null>(null);
  const [flow, setFlow] = useState<Flow>({ kind: 'list' });
  const [hidden, setHidden] = useState<{ query: string | null; results: HiddenResult[] }>({ query: null, results: [] });
  const [takeoverRequest, setTakeoverRequest] = useState<string | null>(null);
  const [menu, setMenu] = useState<'closed' | 'open' | 'rename' | 'confirmLeave'>('closed');
  const [renameError, setRenameError] = useState<string | null>(null);
  // the sheet keeps showing what it showed while it slides down
  const lastMenu = useLastDefined(menu === 'closed' ? null : menu);
  const sheet = usePresence(menu !== 'closed');
  const shownMenu = menu !== 'closed' ? menu : sheet.mounted ? lastMenu : 'closed';
  const [connected, setConnected] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const pendingWho = useRef<Who | null>(null);
  /** "Play here again": claim this player as soon as the new connection is up. */
  const claimOnConnect = useRef<string | null>(null);
  /** The player this phone is right now (for the Moved screen). */
  const meRef = useRef<Who | null>(null);
  const [generation, setGeneration] = useState(0);

  const emit = useCallback((event: string, body: unknown) => socketRef.current?.emit(event, body), []);

  useEffect(() => {
    (window as unknown as { __bbHydrated?: boolean }).__bbHydrated = true;
    diag(`app started · connecting to ${serverUrl()}/play`);
    const socket = io(`${serverUrl()}/play`, { path: '/socket.io', transports: ['websocket'], auth: { token: deviceToken() }, reconnectionDelayMax: 4000 });
    socketRef.current = socket;
    socket.on('connect', () => {
      diag('socket CONNECTED');
      setConnected(true);
      if (claimOnConnect.current) {
        socket.emit(IDENTITY_EVENTS.claimPlayer, { playerId: claimOnConnect.current });
        claimOnConnect.current = null;
      }
    });
    socket.on('disconnect', (reason) => {
      diag(`socket disconnected: ${reason}`);
      setConnected(false);
    });
    socket.on('connect_error', (e) => diag(`socket connect_error: ${e.message}`));
    // Connection check (laptop): answer the server's round-trip probe at once.
    socket.on(SERVER_EVENTS.probe, (_body: unknown, ack?: () => void) => ack?.());
    socket.on(SERVER_EVENTS.identity, (id: Identity) => {
      setIdentity(id);
      if (id.status === 'active') {
        setFlow({ kind: 'list' });
        setMenu('closed');
      }
    });
    socket.on(SERVER_EVENTS.view, (v: PhoneView) => {
      diag(`view received (screen: ${v.game?.join ? (v.game.join.nightOpen ? 'join list' : 'night not open') : 'game'})`);
      setView((cur) => (cur && cur.seq > v.seq ? cur : v));
    });
    socket.on(SERVER_EVENTS.claimPending, (p: { requestId: string; reason: string }) => {
      setFlow({ kind: 'waiting', requestId: p.requestId, reason: p.reason, who: pendingWho.current ?? { name: '…', color: '#B9C2D9', photoUrl: null } });
    });
    socket.on(SERVER_EVENTS.claimRejected, () => setFlow({ kind: 'rejected', who: pendingWho.current }));
    socket.on(SERVER_EVENTS.takeoverRequired, (p: { playerId: string }) => setFlow({ kind: 'takeover', playerId: p.playerId, who: pendingWho.current ?? { name: '…', color: '#B9C2D9', photoUrl: null }, transfer: false }));
    socket.on(SERVER_EVENTS.transferRequired, (p: { playerId: string }) => setFlow({ kind: 'takeover', playerId: p.playerId, who: pendingWho.current ?? { name: '…', color: '#B9C2D9', photoUrl: null }, transfer: true }));
    socket.on(SERVER_EVENTS.takeoverRequest, (p: { requestId: string }) => setTakeoverRequest(p.requestId));
    socket.on(SERVER_EVENTS.hiddenResults, (r: { query: string; results: HiddenResult[] }) => setHidden({ query: r.query, results: r.results }));
    socket.on(SERVER_EVENTS.replaced, (p: { playerId: string }) => {
      pendingWho.current = meRef.current;
      setFlow({ kind: 'moved', who: meRef.current, playerId: p.playerId });
      setIdentity({ status: 'anonymous' });
    });
    socket.on(SERVER_EVENTS.removed, (p: { reason: string }) => {
      setFlow({ kind: 'removed', reason: p.reason });
      setIdentity({ status: 'anonymous' });
      setView(null);
    });
    socket.on(SERVER_EVENTS.rejected, (r: RejectedPayload) => {
      if (r.code === 'rateLimited') setNotice('Slow down a little and try again.');
      else if (r.event === LOBBY_EVENTS.pickGame && r.message === 'gameNotAvailable') setNotice('Not ready yet — this game comes with its own milestone.');
      else if (r.event === LOBBY_EVENTS.pickGame && r.code === 'alreadyTaken') setNotice('Someone else is already setting up a game.');
      else if (r.event === IDENTITY_EVENTS.rename) {
        setMenu('rename');
        setRenameError(r.message === 'renameOnlyInLobby' ? 'Rename is only in the lobby or menu.' : 'That didn’t work — check the names and try again.');
      }
      else if (r.event === IDENTITY_EVENTS.claimPlayer && r.message === 'noOpenNight') setNotice('The laptop hasn’t started tonight yet.');
      else if (r.event === IDENTITY_EVENTS.claimPlayer || r.event === IDENTITY_EVENTS.newPlayer || r.event === IDENTITY_EVENTS.confirmTakeover) setNotice('That didn’t work. Try again.');
    });
    // Leaving the page (tab closed, navigating away, page frozen in the back/forward cache): say goodbye
    // at once so the laptop shows the phone as offline right away instead of after the ping timeout.
    const bye = () => socket.disconnect();
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) socket.connect();
    };
    window.addEventListener('pagehide', bye);
    window.addEventListener('pageshow', back);
    return () => {
      window.removeEventListener('pagehide', bye);
      window.removeEventListener('pageshow', back);
      socket.disconnect();
    };
  }, [generation]);

  // Keep the screen awake while /play is open (ux-ui.md; browser support varies).
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const wake = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    const request = () => void wake?.request('screen').then((l) => (lock = l)).catch(() => undefined);
    request();
    const onVisible = () => document.visibilityState === 'visible' && request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const join = view?.game?.join;
  const returnAs = identity?.status === 'returnOnly' ? (view?.game?.returnOnly ?? null) : null;

  function claim(p: { id: string; name: string; color: string; photoUrl: string | null }) {
    pendingWho.current = { name: p.name, color: p.color, photoUrl: p.photoUrl };
    emit(IDENTITY_EVENTS.claimPlayer, { playerId: p.id });
  }
  function reconnect() {
    setFlow({ kind: 'list' });
    setView(null);
    setIdentity(null);
    setGeneration((g) => g + 1);
  }

  const active = identity?.status === 'active' ? identity.playerId : null;
  const me = active ? view?.players.find((p) => p.id === active) : undefined;
  useEffect(() => {
    if (me) meRef.current = { name: me.name, color: me.color, photoUrl: me.photoUrl };
  }, [me]);

  let body;
  if (!connected && identity === null) {
    body = <Notice title="Connecting…" line="Looking for the game server" sub="Make sure you’re on the same Wi-Fi as the laptop." />;
  } else if (flow.kind === 'removed') {
    body =
      flow.reason === 'kicked' ? (
        <Notice title="Removed" line="The host removed you from tonight." sub="Ask the host if you want to come back." action={{ label: 'Back to the list', onClick: reconnect }} />
      ) : (
        <Notice title="Good night!" line="Tonight is over." sub="Thanks for playing." action={{ label: 'Back to the start', onClick: reconnect }} />
      );
  } else if (flow.kind === 'moved') {
    body = (
      <Moved
        who={flow.who}
        onPlayHere={() => {
          claimOnConnect.current = flow.playerId;
          setFlow({ kind: 'list' });
          setGeneration((g) => g + 1);
        }}
      />
    );
  } else if (active) {
    const players = view?.players ?? [];
    const lobby = view?.game?.lobby;
    if (view && (view.screen === 'game' || view.screen === 'winner')) {
      const gameKey = view.game?.gameKey;
      const name = gameKey && isGameKey(gameKey) ? GAME_DISPLAY_NAMES[gameKey] : 'A game';
      body = view.game?.engine?.inGame ? <Notice title="Game on!" line={name} sub="This game’s phone screen comes with the game (next milestones)." /> : <GameInProgress name={me?.name ?? ''} gameName={name} />;
    } else if (view?.screen === 'setup' && view.game?.setup) {
      const s = view.game.setup;
      const game = isGameKey(s.game) ? GAME_DISPLAY_NAMES[s.game] : s.game;
      const owner = players.find((p) => p.id === s.owner)?.name ?? 'Someone';
      body =
        s.owner === active ? (
          <Notice title={game} line="This game’s setup screen comes with its game milestone." action={{ label: 'Back to the menu', onClick: () => emit(LOBBY_EVENTS.backFromSetup, {}) }} />
        ) : (
          <Notice title={game} line={`${owner} is setting up ${game}…`} sub="Your phone switches when it starts." />
        );
    } else if (view?.game?.scoreboard && me) {
      body = <PhoneScoreboard board={view.game.scoreboard} me={me} onTab={(tab) => emit(LOBBY_EVENTS.showScoreboard, { tab })} onHide={() => emit(LOBBY_EVENTS.hideScoreboard, {})} />;
    } else if (lobby?.menuOpen) {
      body = <PhoneMenu lobby={lobby} onPick={(game) => emit(LOBBY_EVENTS.pickGame, { game })} onScores={() => emit(LOBBY_EVENTS.showScoreboard, { tab: 'tonight' })} />;
    } else {
      const missing = players.filter((p) => lobby?.missing.includes(p.id)).map((p) => p.name);
      body = (
        <PhoneLobby
          me={{ name: me?.name ?? '…', color: me?.color ?? '#B9C2D9', photoUrl: me?.photoUrl ?? null }}
          players={players}
          expected={players.length + (lobby?.notJoinedYet ?? 0)}
          ready={!!lobby?.ready && (lobby?.notJoinedYet ?? 0) === 0}
          readyText={readinessText(missing, lobby?.notJoinedYet ?? 0, !!lobby?.ready)}
          onPickGame={() => emit(LOBBY_EVENTS.openMenu, {})}
          onScores={() => emit(LOBBY_EVENTS.showScoreboard, { tab: 'tonight' })}
        />
      );
    }
  } else if (!join) {
    body = <Notice title="Connecting…" line="Getting tonight’s list" />;
  } else if (!join.nightOpen) {
    body = <Notice title="Hang on!" line="The laptop hasn’t started tonight yet." sub="This page updates by itself." />;
  } else if (flow.kind === 'notOnList') {
    body = (
      <NotOnList
        results={hidden.results}
        searched={hidden.query}
        onSearch={(name) => emit(IDENTITY_EVENTS.searchHidden, { name })}
        onPick={(r) => claim({ id: r.id, name: r.name, color: r.color, photoUrl: r.photoUrl })}
        onNew={() => setFlow({ kind: 'newPlayer' })}
        onBack={() => setFlow({ kind: 'list' })}
      />
    );
  } else if (flow.kind === 'newPlayer') {
    body = (
      <NewPlayer
        busy={false}
        onBack={() => setFlow({ kind: 'notOnList' })}
        onSubmit={(v) => {
          pendingWho.current = { name: v.en, color: '#B9C2D9', photoUrl: null };
          emit(IDENTITY_EVENTS.newPlayer, { en: v.en, ...(v.ar ? { ar: v.ar } : {}), ...(v.hy ? { hy: v.hy } : {}), pronoun: v.pronoun });
        }}
      />
    );
  } else if (flow.kind === 'waiting') {
    body = (
      <Waiting
        who={flow.who}
        reason={flow.reason}
        onCancel={() => {
          emit(IDENTITY_EVENTS.cancelClaim, { requestId: flow.requestId });
          setFlow({ kind: 'list' });
        }}
      />
    );
  } else if (flow.kind === 'rejected') {
    body = <Rejected who={flow.who} onBack={() => setFlow({ kind: 'list' })} />;
  } else if (flow.kind === 'takeover') {
    body = (
      <TakeOver
        who={flow.who}
        transfer={flow.transfer}
        onYes={() => emit(IDENTITY_EVENTS.confirmTakeover, { playerId: flow.playerId })}
        onCancel={() => setFlow({ kind: 'list' })}
      />
    );
  } else {
    body = <JoinList players={join.players ?? []} returnAs={returnAs} onPick={claim} onNotOnList={() => setFlow({ kind: 'notOnList' })} onComeBack={() => returnAs && claim(returnAs)} />;
  }

  return (
    <PhoneFrame menu={active ? <GearButton onClick={() => setMenu('open')} /> : null} docked={!!takeoverRequest} hideBrand={!!active && !!view?.game?.lobby?.menuOpen && !view?.game?.scoreboard && view?.screen === 'menu'}>
      {body}
      {!connected && identity !== null ? <p className="bb-sr-only" role="status">Reconnecting</p> : null}
      {!connected && identity !== null ? <div style={reconnectStyle}>Reconnecting…</div> : null}
      {notice ? <div style={toastStyle} role="status">{notice}</div> : null}
      {takeoverRequest ? (
        <Dock title="Another phone wants to play as you">
          <p style={sheetText}>If you allow it, this phone stops and your score and spot move to the other phone.</p>
          <PhoneButton
            label="Allow — move to the other phone"
            fill="#E8302E"
            ink="#FFFFFF"
            onClick={() => {
              emit(IDENTITY_EVENTS.approveTakeover, { requestId: takeoverRequest });
              setTakeoverRequest(null);
            }}
          />
          <PhoneButton
            label="No, keep playing here"
            fill="#EAF0FF"
            shape="b"
            onClick={() => {
              emit(IDENTITY_EVENTS.rejectTakeover, { requestId: takeoverRequest });
              setTakeoverRequest(null);
            }}
          />
        </Dock>
      ) : null}
      {shownMenu === 'open' ? (
        <SettingsSheet
          closing={sheet.closing}
          name={me?.name ?? 'Menu'}
          canRename={view?.screen === 'menu' || view?.screen === 'setup'}
          onRename={() => {
            setRenameError(null);
            setMenu('rename');
          }}
          onLeave={() => setMenu('confirmLeave')}
          onClose={() => setMenu('closed')}
        />
      ) : null}
      {shownMenu === 'rename' ? (
        <RenameSheet
          closing={sheet.closing}
          names={view?.you?.names ?? { en: me?.name ?? '', ar: null, hy: null }}
          busy={false}
          error={renameError}
          onSave={(n) => {
            emit(IDENTITY_EVENTS.rename, { en: n.en, ar: n.ar, hy: n.hy });
            setRenameError(null);
            setMenu('closed');
          }}
          onCancel={() => setMenu('closed')}
        />
      ) : null}
      {shownMenu === 'confirmLeave' ? (
        <Sheet title="Leave tonight?" onClose={() => setMenu('closed')} closing={sheet.closing}>
          <p style={sheetText}>You can come back later on this phone — you keep your spot.</p>
          <PhoneButton
            label="Yes, leave tonight"
            fill="#E8302E"
            ink="#FFFFFF"
            onClick={() => {
              emit(IDENTITY_EVENTS.leaveNight, {});
              setMenu('closed');
            }}
          />
          <PhoneButton label="Stay" fill="#EAF0FF" shape="b" onClick={() => setMenu('closed')} />
        </Sheet>
      ) : null}
    </PhoneFrame>
  );
}

/**
 * Lobby readiness line (owner review 2026-12-08): "Everyone's here" only when every expected player
 * (joined + roster players not joined yet) has joined AND is connected. Joined ≠ connected: a
 * disconnected member is named as reconnecting; not-yet-joined players are counted. Picking a game
 * with fewer players stays possible (Start / Start now rules unchanged).
 */
function readinessText(missing: string[], notJoinedYet: number, allJoinedConnected: boolean): string {
  if (missing.length) return `Waiting for ${missing.length <= 3 ? missing.join(', ') : `${missing.slice(0, 2).join(', ')} and ${missing.length - 2} more`} to reconnect…`;
  if (notJoinedYet > 0) return `Waiting for ${notJoinedYet} more player${notJoinedYet === 1 ? '' : 's'} to join…`;
  return allJoinedConnected ? 'Everyone’s here.' : ' ';
}

const sheetText = { margin: 0, fontSize: 15, fontWeight: 700, lineHeight: 1.4, color: '#C9D4FF' } as const;
const toastStyle = { pointerEvents: 'none', position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', background: '#0E0F24', color: '#FFF4D6', padding: '12px 18px', borderRadius: 12, fontSize: 15, fontWeight: 800, zIndex: 40, maxWidth: '90vw' } as const;
const reconnectStyle = { position: 'fixed', left: 0, right: 0, top: 0, background: '#FFC94A', color: '#0E0F24', textAlign: 'center', padding: '8px 12px', fontSize: 15, fontWeight: 800, zIndex: 40 } as const;
