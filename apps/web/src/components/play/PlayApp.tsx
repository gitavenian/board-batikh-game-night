'use client';

import { GAME_DISPLAY_NAMES, GAME_EVENTS, IDENTITY_EVENTS, LOBBY_EVENTS, SERVER_EVENTS, isGameKey, type PublicPlayer, type RejectedPayload } from '@board-batikh/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { acquireDeviceToken, rememberDeviceToken } from '@/lib/device-token';
import { serverUrl } from '@/lib/server-url';
import { useLastDefined, usePresence } from '@/components/shell/usePresence';
import type { LobbyInfo, ScoreboardView, SetupInfo } from '@/lib/view-types';
import { PhoneGame } from '@/components/game/PhoneGame';
import type { GameScreenView, PlayerEngine } from '@/components/game/types';
import { PhoneNightSummary } from '@/components/ending/PhoneNightSummary';
import type { PersonalSummary } from '@/components/ending/types';
import gameStyles from '@/components/game/game.module.css';
import { diag } from './DevDiagnostics';
import { GearButton, PhoneButton, PhoneFrame, Dock, Sheet } from './PhoneParts';
import { PhoneMenu } from './PhoneMenu';
import { TestSetup } from './TestSetup';
import { HerdSetupPhone } from '@/components/games/herd/HerdPhone';
import { themedGame } from '@/components/games/themes';
import { CahSetupPhone } from '@/components/games/cah/CahPhone';
import { MemeSetupPhone } from '@/components/games/meme/MemePhone';
import { FishySetupPhone } from '@/components/games/fishy/FishyPhone';
import { EaySetupPhone } from '@/components/games/eay/EayPhone';
import { QuiplashSetupPhone } from '@/components/games/quiplash/QuiplashPhone';
import { HuesSetupPhone } from '@/components/games/hues/HuesPhone';
import { WavelengthSetupPhone } from '@/components/games/wavelength/WavelengthPhone';
import type { HerdSetupView } from '@/components/games/herd/types';
import { PhoneScoreboard } from './PhoneScoreboard';
import { ConfirmManageSheet, RenameSheet, SettingsSheet, TimersSheet, type GameControls, type ManageAction, type ManageInfo, type MyNames } from './PhoneSettings';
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
    engine?: { inGame: boolean; phaseId?: string; canPause?: boolean; canResume?: boolean; manage?: ManageInfo };
    test?: boolean;
    gameKey?: string;
  };
}

/** Local flow while not (yet) playing. Everything decisive comes from the server. */
type Flow =
  | { kind: 'list' }
  | { kind: 'notOnList' }
  | { kind: 'newPlayer' }
  | { kind: 'waiting'; requestId: string; reason: string; who: Who; expiresAt?: number }
  | { kind: 'rejected'; who: Who | null }
  | { kind: 'takeover'; playerId: string; who: Who; transfer: boolean }
  | { kind: 'moved'; who: Who | null; playerId: string }
  | { kind: 'removed'; reason: string; summary?: PersonalSummary };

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
  const [takeoverRequest, setTakeoverRequest] = useState<{ id: string; expiresAt: number } | null>(null);
  const [menu, setMenu] = useState<'closed' | 'open' | 'rename' | 'confirmLeave' | 'skip' | 'finish' | 'cancel' | 'timers'>('closed');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [lostSince, setLostSince] = useState<number | null>(null);
  const [lostLong, setLostLong] = useState(false);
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
  /**
   * The avatar this phone tapped and is still waiting on (first claim / kicked return). Asked again after
   * every reconnection: an approval the laptop gave while this phone was offline is kept by the server for
   * this device and only reaches it through a new claim (2026-12-15: the phone otherwise stayed on
   * "Waiting for the laptop" after the Approve). Not yet decided → the server returns the same request.
   */
  const waitingClaim = useRef<string | null>(null);
  /** The player this phone is right now (for the Moved screen). */
  const meRef = useRef<Who | null>(null);
  const [generation, setGeneration] = useState(0);
  /** Identity as last told by the server (for "Welcome back" without a tap). */
  const identityRef = useRef<Identity | null>(null);
  /** This phone tapped an avatar / Come back / Play here again: becoming active is not a "welcome back". */
  const claimTapped = useRef(false);
  const lostLongRef = useRef(false);
  const [welcome, setWelcome] = useState(false);

  const emit = useCallback((event: string, body: unknown) => socketRef.current?.emit(event, body), []);
  // ⚙️ in-game controls (owner 2026-12-14): everyone may pause/resume; game management only when the
  // server sent `manage` (designated admin, verified server-side). Opening the sheet never pauses.
  const engineView = view?.screen === 'game' && view.game?.engine?.inGame ? view.game.engine : null;
  const manage = engineView?.manage;
  const lastManage = useLastDefined(manage ?? null);
  const controls: GameControls | null = engineView ? { canPause: !!engineView.canPause, canResume: !!engineView.canResume, ...(manage ? { manage } : {}) } : null;
  // the game ended / moved on: an open admin confirmation or timer sheet closes by itself (state adjusted during render)
  if (!manage && (menu === 'skip' || menu === 'finish' || menu === 'cancel' || menu === 'timers')) setMenu('closed');
  const onManage = (action: ManageAction) => {
    const phaseId = engineView?.phaseId;
    if (action === 'pause') emit(GAME_EVENTS.pauseGame, {});
    else if (action === 'resume') emit(GAME_EVENTS.resume, {});
    else if (action === 'addTime') {
      if (phaseId) emit(GAME_EVENTS.manageAddTime, { requestId: newRequestId(), phaseId });
    } else {
      setMenu(action);
      return;
    }
    setMenu('closed');
  };

  /** Opens this page's /play socket with the tab's device token; returns the cleanup. */
  function wire(token: string): () => void {
    const socket = io(`${serverUrl()}/play`, { path: '/socket.io', transports: ['websocket'], auth: { token }, reconnectionDelayMax: 4000 });
    socketRef.current = socket;
    // A (re)connection may reach a restarted server whose view numbers start again: accept its next view.
    let fresh = true;
    /** This connection follows a long drop-out ("Connection lost" was showing). */
    let afterLongLoss = false;
    socket.on('connect', () => {
      fresh = true;
      afterLongLoss = lostLongRef.current;
      diag('socket CONNECTED');
      setConnected(true);
      setLostSince(null);
      setLostLong(false);
      if (claimOnConnect.current) {
        claimTapped.current = true;
        socket.emit(IDENTITY_EVENTS.claimPlayer, { playerId: claimOnConnect.current });
        claimOnConnect.current = null;
      } else if (waitingClaim.current) {
        claimTapped.current = true;
        socket.emit(IDENTITY_EVENTS.claimPlayer, { playerId: waitingClaim.current });
      }
    });
    socket.on('disconnect', (reason) => {
      diag(`socket disconnected: ${reason}`);
      setConnected(false);
      if (reason !== 'io client disconnect') setLostSince(Date.now());
    });
    socket.on('connect_error', (e) => diag(`socket connect_error: ${e.message}`));
    // Connection check (laptop): answer the server's round-trip probe at once.
    socket.on(SERVER_EVENTS.probe, (_body: unknown, ack?: () => void) => ack?.());
    socket.on(SERVER_EVENTS.identity, (id: Identity) => {
      const before = identityRef.current;
      identityRef.current = id;
      setIdentity(id);
      // the server recognised this tab's token as a player's session: remember it for this browser
      if (id.status !== 'anonymous') rememberDeviceToken(token);
      if (id.status === 'active') {
        waitingClaim.current = null;
        // "Welcome back": recognised without tapping an avatar (page reopened / reloaded, or back after
        // a long drop-out) → straight to the current screen with a short greeting.
        if (!claimTapped.current && (before?.status !== 'active' || afterLongLoss)) setWelcome(true);
        afterLongLoss = false;
        claimTapped.current = false;
        setFlow({ kind: 'list' });
        setMenu('closed');
      }
    });
    socket.on(SERVER_EVENTS.view, (v: PhoneView) => {
      diag(`view received (screen: ${v.game?.join ? (v.game.join.nightOpen ? 'join list' : 'night not open') : 'game'})`);
      const accept = fresh;
      fresh = false;
      setView((cur) => (!accept && cur && cur.seq > v.seq ? cur : v));
      setReceivedAt(Date.now());
    });
    socket.on(SERVER_EVENTS.claimPending, (p: { requestId: string; reason: string; expiresInMs?: number }) => {
      setFlow({ kind: 'waiting', requestId: p.requestId, reason: p.reason, who: pendingWho.current ?? { name: '…', color: '#B9C2D9', photoUrl: null }, ...(typeof p.expiresInMs === 'number' ? { expiresAt: Date.now() + p.expiresInMs } : {}) });
    });
    socket.on(SERVER_EVENTS.claimRejected, (p: { requestId?: string; reason?: string }) => {
      waitingClaim.current = null; // decided, replaced or over: never asked again by itself
      if (p?.reason === 'superseded' || p?.reason === 'requesterGone') {
        // not a "no": the request is simply over (a newer request, or this phone is already in)
        setFlow((f) => (f.kind === 'waiting' && f.requestId === p.requestId ? { kind: 'list' } : f));
        if (p.reason === 'superseded') setNotice('That request was replaced — tap your avatar again if needed.');
        return;
      }
      setFlow({ kind: 'rejected', who: pendingWho.current });
    });
    socket.on(SERVER_EVENTS.takeoverRequired, (p: { playerId: string }) => (waitingClaim.current = null, setFlow({ kind: 'takeover', playerId: p.playerId, who: pendingWho.current ?? { name: '…', color: '#B9C2D9', photoUrl: null }, transfer: false })));
    socket.on(SERVER_EVENTS.transferRequired, (p: { playerId: string }) => (waitingClaim.current = null, setFlow({ kind: 'takeover', playerId: p.playerId, who: pendingWho.current ?? { name: '…', color: '#B9C2D9', photoUrl: null }, transfer: true })));
    socket.on(SERVER_EVENTS.takeoverRequest, (p: { requestId: string; expiresInMs?: number }) => setTakeoverRequest({ id: p.requestId, expiresAt: Date.now() + (typeof p.expiresInMs === 'number' ? p.expiresInMs : 120_000) }));
    socket.on(SERVER_EVENTS.takeoverRequestClosed, (p: { requestId: string }) => setTakeoverRequest((cur) => (cur && cur.id === p.requestId ? null : cur)));
    socket.on(SERVER_EVENTS.hiddenResults, (r: { query: string; results: HiddenResult[] }) => setHidden({ query: r.query, results: r.results }));
    socket.on(SERVER_EVENTS.replaced, (p: { playerId: string }) => {
      pendingWho.current = meRef.current;
      setFlow({ kind: 'moved', who: meRef.current, playerId: p.playerId });
      setIdentity({ status: 'anonymous' });
      identityRef.current = { status: 'anonymous' };
    });
    socket.on(SERVER_EVENTS.removed, (p: { reason: string; summary?: PersonalSummary }) => {
      waitingClaim.current = null;
      setFlow({ kind: 'removed', reason: p.reason, ...(p.summary ? { summary: p.summary } : {}) });
      setIdentity({ status: 'anonymous' });
      identityRef.current = { status: 'anonymous' };
      setView(null);
    });
    socket.on(SERVER_EVENTS.rejected, (r: RejectedPayload) => {
      if (r.event === IDENTITY_EVENTS.claimPlayer) waitingClaim.current = null; // refused: the phone shows a notice and its list
      if (r.code === 'rateLimited') setNotice('Slow down a little and try again.');
      else if (r.event === LOBBY_EVENTS.pickGame && r.message === 'gameNotAvailable') setNotice('Not ready yet — this game comes with its own milestone.');
      else if (r.event === LOBBY_EVENTS.pickGame && r.code === 'alreadyTaken') setNotice('Someone else is already setting up a game.');
      // CAH / Meme: generic on purpose — the reason is never revealed (private restrictions)
      else if (r.code === 'combinationNotAllowed') setNotice('That combination can’t be played. Pick other cards.');
      else if ((r.event === LOBBY_EVENTS.start || r.event === LOBBY_EVENTS.startNow) && r.code === 'contentExhausted') setNotice('Not enough cards in the chosen packs.');
      else if ((r.event === LOBBY_EVENTS.start || r.event === LOBBY_EVENTS.startNow) && r.code === 'notAllowed') setNotice('This game needs more players.');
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
  }

  useEffect(() => {
    (window as unknown as { __bbHydrated?: boolean }).__bbHydrated = true;
    diag(`app started · connecting to ${serverUrl()}/play`);
    // The device token is decided once per page (it may wait briefly to see whether another live tab of
    // this browser holds the remembered one — see lib/device-token.ts).
    let stop: (() => void) | null = null;
    let cancelled = false;
    void acquireDeviceToken().then((token) => {
      if (!cancelled) stop = wire(token);
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [generation]); // wire() only uses refs and state setters

  // A take-over prompt / a waiting request ends by itself when the server's request expires.
  useEffect(() => {
    if (!takeoverRequest) return;
    const t = setTimeout(() => setTakeoverRequest((cur) => (cur === takeoverRequest ? null : cur)), Math.max(0, takeoverRequest.expiresAt - Date.now()));
    return () => clearTimeout(t);
  }, [takeoverRequest]);
  const waitingUntil = flow.kind === 'waiting' ? flow.expiresAt : undefined;
  const waitingId = flow.kind === 'waiting' ? flow.requestId : undefined;
  useEffect(() => {
    if (waitingUntil === undefined) return;
    const t = setTimeout(() => {
      setFlow((f) => (f.kind === 'waiting' && f.requestId === waitingId ? { kind: 'list' } : f));
      setNotice('No answer in time — tap your avatar to ask again.');
    }, Math.max(0, waitingUntil - Date.now()) + 500);
    return () => clearTimeout(t);
  }, [waitingUntil, waitingId]);

  useEffect(() => {
    lostLongRef.current = lostLong;
  }, [lostLong]);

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

  // ux-ui.md "Wi-Fi changed": a phone that can't reach the server for a while says so itself.
  useEffect(() => {
    if (lostSince === null) return;
    const t = setTimeout(() => setLostLong(true), 6000);
    return () => clearTimeout(t);
  }, [lostSince]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const join = view?.game?.join;
  const returnAs = identity?.status === 'returnOnly' ? (view?.game?.returnOnly ?? null) : null;

  function claim(p: { id: string; name: string; color: string; photoUrl: string | null }) {
    pendingWho.current = { name: p.name, color: p.color, photoUrl: p.photoUrl };
    claimTapped.current = true;
    waitingClaim.current = p.id;
    emit(IDENTITY_EVENTS.claimPlayer, { playerId: p.id });
  }
  function reconnect() {
    setFlow({ kind: 'list' });
    setView(null);
    setIdentity(null);
    identityRef.current = null;
    claimTapped.current = false;
    setGeneration((g) => g + 1);
  }

  const active = identity?.status === 'active' ? identity.playerId : null;
  const me = active ? view?.players.find((p) => p.id === active) : undefined;
  useEffect(() => {
    if (me) meRef.current = { name: me.name, color: me.color, photoUrl: me.photoUrl };
  }, [me]);
  // "Welcome back, <name>!" for a few seconds once the returning phone's own view (with its name) is here.
  useEffect(() => {
    if (!welcome) return;
    const t = setTimeout(() => setWelcome(false), 4000);
    return () => clearTimeout(t);
  }, [welcome]);
  const welcomeText = welcome && me?.name && !notice ? `Welcome back, ${me.name}!` : null;

  let body;
  if (!connected && identity === null) {
    body = <Notice title="Connecting…" line="Looking for the game server" sub="Make sure you’re on the same Wi-Fi as the laptop." />;
  } else if (flow.kind === 'removed' && flow.reason === 'nightEnded' && flow.summary) {
    body = <PhoneNightSummary summary={flow.summary} onDone={reconnect} />;
  } else if (lostLong && identity?.status === 'active') {
    body = (
      <div className={gameStyles.lost} role="alert">
        <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
          <path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0" />
          <circle cx="12" cy="19.5" r="1.2" fill="#FFFFFF" />
        </svg>
        {/* owner D3 2026-12-14: one clear line; the socket keeps retrying by itself (no button needed) */}
        <h1>Connection lost. Trying to reconnect…</h1>
        <p>Your spot in the game is saved — this page reconnects by itself.</p>
        <small>
          If the big screen shows a <span className={gameStyles.gold}>new code</span>, scan it with your camera and tap your avatar.
        </small>
      </div>
    );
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
      body = view.game?.engine?.inGame || view.screen === 'winner' ? <PhoneGame view={view as unknown as GameScreenView<PlayerEngine>} receivedAt={receivedAt} emit={emit} /> : <GameInProgress name={me?.name ?? ''} gameName={name} />;
    } else if (view?.screen === 'setup' && view.game?.setup) {
      const s = view.game.setup;
      const game = (view.game?.lobby?.testGames ?? []).includes(s.game) ? 'Test game' : isGameKey(s.game) ? GAME_DISPLAY_NAMES[s.game] : s.game;
      const owner = players.find((p) => p.id === s.owner)?.name ?? 'Someone';
      body =
        s.game === 'herd' ? (
          <HerdSetupPhone setup={s as unknown as HerdSetupView} isOwner={s.owner === active} ownerName={owner} players={players} canStartNow={!!(view.game as { canStartNow?: boolean }).canStartNow} emit={emit} />
        ) : s.game === 'cah' ? (
          <CahSetupPhone setup={s as unknown as HerdSetupView} isOwner={s.owner === active} ownerName={owner} players={players} canStartNow={!!(view.game as { canStartNow?: boolean }).canStartNow} emit={emit} />
        ) : s.game === 'meme' ? (
          <MemeSetupPhone setup={s as unknown as HerdSetupView} isOwner={s.owner === active} ownerName={owner} players={players} canStartNow={!!(view.game as { canStartNow?: boolean }).canStartNow} emit={emit} />
        ) : s.game === 'fishy' ? (
          <FishySetupPhone setup={s as unknown as HerdSetupView} isOwner={s.owner === active} ownerName={owner} players={players} canStartNow={!!(view.game as { canStartNow?: boolean }).canStartNow} emit={emit} />
        ) : s.game === 'eay' ? (
          <EaySetupPhone setup={s as unknown as HerdSetupView} isOwner={s.owner === active} ownerName={owner} players={players} canStartNow={!!(view.game as { canStartNow?: boolean }).canStartNow} emit={emit} />
        ) : s.game === 'quiplash' ? (
          <QuiplashSetupPhone setup={s as unknown as HerdSetupView} isOwner={s.owner === active} ownerName={owner} players={players} canStartNow={!!(view.game as { canStartNow?: boolean }).canStartNow} emit={emit} />
        ) : s.game === 'wavelength' ? (
          <WavelengthSetupPhone setup={s as unknown as HerdSetupView} isOwner={s.owner === active} ownerName={owner} players={players} canStartNow={!!(view.game as { canStartNow?: boolean }).canStartNow} emit={emit} />
        ) : s.game === 'hues' && !(view.game?.lobby?.testGames ?? []).includes('hues') ? (
          <HuesSetupPhone setup={s as unknown as HerdSetupView} isOwner={s.owner === active} ownerName={owner} players={players} canStartNow={!!(view.game as { canStartNow?: boolean }).canStartNow} emit={emit} />
        ) : s.owner === active && (view.game?.lobby?.testGames ?? []).includes(s.game) ? (
          <TestSetup settings={(s as unknown as { settings: Record<string, unknown> }).settings ?? {}} allowEdits={!!(s as unknown as { allowEdits?: boolean }).allowEdits} canStartNow={!!(view.game as { canStartNow?: boolean }).canStartNow} emit={emit} />
        ) : s.owner === active ? (
          <Notice title={game} line="This game’s setup screen comes with its game milestone." action={{ label: 'Back to the menu', onClick: () => emit(LOBBY_EVENTS.backFromSetup, {}) }} />
        ) : (
          <Notice title={game} line={`${owner} is setting up ${game}…`} sub="Your phone switches when it starts." />
        );
      // owner 2026-12-13: minimum participants — shown on every phone (server refuses Start below it)
      const minInfo = s as unknown as { tooFew?: boolean; minPlayers?: number; participants?: number };
      if (minInfo.tooFew && s.game !== 'hues' && s.game !== 'quiplash' && s.game !== 'wavelength') {
        body = (
          <>
            <div className={gameStyles.takeOverBar} role="status">
              <span>
                {game} needs at least {minInfo.minPlayers} players ({minInfo.participants} here)
              </span>
            </div>
            {body}
          </>
        );
      }
      // design.md Topic 8: while the setup person's phone is offline, any other phone can take the setup
      // over (first tap wins; settings kept) — shared for every game.
      if ((view.game as { canTakeOverSetup?: boolean }).canTakeOverSetup) {
        body = (
          <>
            <div className={gameStyles.takeOverBar} role="status">
              <span>{owner}’s phone is offline</span>
              <button type="button" onClick={() => emit(LOBBY_EVENTS.takeOverSetup, {})}>
                Take over the setup
              </button>
            </div>
            {body}
          </>
        );
      }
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
          waitingClaim.current = null;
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
    <PhoneFrame game={active && flow.kind !== 'removed' ? themedGame(view) : null} menu={active ? <GearButton onClick={() => setMenu('open')} /> : null} docked={!!takeoverRequest} hideBrand={!!active && !!view?.game?.lobby?.menuOpen && !view?.game?.scoreboard && view?.screen === 'menu'}>
      {body}
      {!connected && identity !== null ? <p className="bb-sr-only" role="status">Reconnecting</p> : null}
      {!connected && identity !== null && flow.kind !== 'removed' && !lostLong ? <div style={reconnectStyle}>Reconnecting…</div> : null}
      {notice ? <div style={toastStyle} role="status">{notice}</div> : null}
      {welcomeText ? <div style={toastStyle} role="status">{welcomeText}</div> : null}
      {takeoverRequest ? (
        <Dock title="Another phone wants to play as you">
          <p style={sheetText}>If you allow it, this phone stops and your score and spot move to the other phone.</p>
          <PhoneButton
            label="Allow — move to the other phone"
            fill="#E8302E"
            ink="#FFFFFF"
            onClick={() => {
              emit(IDENTITY_EVENTS.approveTakeover, { requestId: takeoverRequest.id });
              setTakeoverRequest(null);
            }}
          />
          <PhoneButton
            label="No, keep playing here"
            fill="#EAF0FF"
            shape="b"
            onClick={() => {
              emit(IDENTITY_EVENTS.rejectTakeover, { requestId: takeoverRequest.id });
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
          controls={controls}
          onAction={onManage}
          onRename={() => {
            setRenameError(null);
            setMenu('rename');
          }}
          onLeave={() => setMenu('confirmLeave')}
          onClose={() => setMenu('closed')}
        />
      ) : null}
      {(shownMenu === 'skip' || shownMenu === 'finish' || shownMenu === 'cancel') ? (
        <ConfirmManageSheet
          kind={shownMenu}
          closing={sheet.closing}
          onNo={() => setMenu('open')}
          onYes={() => {
            const phaseId = engineView?.phaseId;
            if (phaseId && manage) {
              if (shownMenu === 'skip') emit(GAME_EVENTS.manageSkip, { phaseId });
              else emit(GAME_EVENTS.manageEnd, { mode: shownMenu === 'finish' ? 'leaderWins' : 'cancel', phaseId });
            }
            setMenu('closed');
          }}
        />
      ) : null}
      {shownMenu === 'timers' && lastManage ? (
        <TimersSheet manage={manage ?? lastManage} closing={sheet.closing} onSet={(key, value) => emit(GAME_EVENTS.manageTimer, { key, value })} onBack={() => setMenu('open')} />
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

/** One id per tap (the server adds time once per id, even if the message is delivered twice). */
function newRequestId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
