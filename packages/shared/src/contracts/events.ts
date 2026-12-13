/**
 * Socket event names (design.md Topic 8).
 * Exact payloads are finalized incrementally in Code; only the names are fixed here.
 * Clients send small commands; the server validates every one and answers with `view` / `rejected`.
 */

/** Server → device */
export const SERVER_EVENTS = {
  view: 'view',
  rejected: 'rejected',
  replaced: 'replaced',
  removed: 'removed',
  pong: 'pong',
  /** Who this device is now: anonymous / active player / return-only (voluntary leaver). */
  identity: 'identity',
  /** Claim waiting for laptop approval (first claim, kicked return, return from another device). */
  claimPending: 'claimPending',
  claimRejected: 'claimRejected',
  /** The player is on another device: ask "Take over?" (or a transfer for a voluntary leaver). */
  takeoverRequired: 'takeoverRequired',
  transferRequired: 'transferRequired',
  /** Sent to the currently authorized device: another device asks to take over. */
  takeoverRequest: 'takeoverRequest',
  /** Sent to the currently authorized device: that request is settled / superseded / gone (close the prompt). */
  takeoverRequestClosed: 'takeoverRequestClosed',
  /** Laptop only: pending approvals + public night state. */
  hostView: 'hostView',
  /** "I'm not on the list": hidden players matching the typed English name (that device only). */
  hiddenResults: 'hiddenResults',
  /** Laptop only: connection check rows (ping time per player). */
  connectionReport: 'connectionReport',
  /** Server → phone: round-trip probe for the connection check (the phone acknowledges at once). */
  probe: 'probe',
} as const;

/** Phones: joining & identity */
export const IDENTITY_EVENTS = {
  hello: 'hello',
  claimPlayer: 'claimPlayer',
  confirmTakeover: 'confirmTakeover',
  searchHidden: 'searchHidden',
  newPlayer: 'newPlayer',
  rename: 'rename',
  leaveNight: 'leaveNight',
  /** Current device approves / rejects a take-over or return transfer. */
  approveTakeover: 'approveTakeover',
  rejectTakeover: 'rejectTakeover',
  /** The waiting device withdraws its own pending request ("Cancel" on Almost in…). */
  cancelClaim: 'cancelClaim',
} as const;

/** Any phone: lobby, menu & setup */
export const LOBBY_EVENTS = {
  /** "Pick a game" in the lobby: opens the shared game menu (projector + every phone). */
  openMenu: 'openMenu',
  pickGame: 'pickGame',
  changeSetting: 'changeSetting',
  takeOverSetup: 'takeOverSetup',
  backFromSetup: 'backFromSetup',
  start: 'start',
  startNow: 'startNow',
  showScoreboard: 'showScoreboard',
  hideScoreboard: 'hideScoreboard',
} as const;

/** Laptop only (/host + ⚙️) */
export const HOST_EVENTS = {
  hostHello: 'hostHello',
  openNight: 'openNight',
  approvePlayer: 'approvePlayer',
  rejectPlayer: 'rejectPlayer',
  pause: 'pause',
  skipRound: 'skipRound',
  kick: 'kick',
  editScore: 'editScore',
  endGame: 'endGame',
  /** Live timer editing from the laptop ⚙️ (2026-12-14). */
  setTimer: 'setTimer',
  hostAddTime: 'hostAddTime',
  nightSettings: 'nightSettings',
  endNight: 'endNight',
  /** "Back to Start night" at the end of the end-of-night show: the laptop stops showing that summary. */
  dismissSummary: 'dismissSummary',
  /** Laptop only: dismiss the notice shown when a saved game could not be restored after a restart. */
  dismissRecoveryNotice: 'dismissRecoveryNotice',
  /** End-of-night show: Next ▶ — { at } = the step it was pressed on; a stale press is ignored (no skipping). */
  summaryNext: 'summaryNext',
  /** "Back" right after Start night: remove tonight while no game has been played (nothing saved). */
  cancelNight: 'cancelNight',
  /** ⚙️ Connection check: measure every joined phone's ping time now. */
  connectionCheck: 'connectionCheck',
} as const;

/** Shared in-game (phones) */
export const GAME_EVENTS = {
  begin: 'begin',
  resume: 'resume',
  disconnectChoice: 'disconnectChoice',
  addTime: 'addTime',
  draft: 'draft',
  submit: 'submit',
  edit: 'edit',
  next: 'next',
  backToMenu: 'backToMenu',
  gameAction: 'gameAction',
  /** Owner 2026-12-14 — any player in the game: pause from the phone ⚙️. */
  pauseGame: 'pauseGame',
  /** Owner 2026-12-14 — designated admin phone only (server-verified): skip / finish (leaders win) / cancel / timers. */
  manageSkip: 'manageSkip',
  manageEnd: 'manageEnd',
  manageTimer: 'manageTimer',
  manageAddTime: 'manageAddTime',
} as const;

/** Diagnostics (connection check screen). */
export const DIAGNOSTIC_EVENTS = {
  ping: 'ping',
} as const;

export const CLIENT_EVENTS = {
  ...IDENTITY_EVENTS,
  ...LOBBY_EVENTS,
  ...HOST_EVENTS,
  ...GAME_EVENTS,
  ...DIAGNOSTIC_EVENTS,
} as const;

export type ServerEventName = (typeof SERVER_EVENTS)[keyof typeof SERVER_EVENTS];
export type ClientEventName = (typeof CLIENT_EVENTS)[keyof typeof CLIENT_EVENTS];

/** Disconnect popup choices (design.md Topic 1). */
export const DISCONNECT_CHOICES = ['wait', 'skip', 'timeoutRules'] as const;
export type DisconnectChoice = (typeof DISCONNECT_CHOICES)[number];

/** End game early (⚙️). */
export const END_GAME_MODES = ['leaderWins', 'cancel'] as const;
export type EndGameMode = (typeof END_GAME_MODES)[number];

/** Kick scope (⚙️). */
export const KICK_SCOPES = ['game', 'night'] as const;
export type KickScope = (typeof KICK_SCOPES)[number];

export interface PingPayload {
  clientSentAt: number;
}
export interface PongPayload {
  clientSentAt: number;
  serverTime: number;
}
