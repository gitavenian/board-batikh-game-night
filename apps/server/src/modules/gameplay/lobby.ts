/**
 * Lobby readiness (design.md Topic 1): Start uses everyone in the lobby and waits until all lobby
 * players are connected. "Start now" starts with those present; missing players wait for the next
 * game. Pure.
 */
export interface LobbyStatus {
  /** Active night members (join order). */
  members: string[];
  present: string[];
  missing: string[];
  ready: boolean;
}

export function lobbyStatus(members: readonly string[], connected: ReadonlySet<string>): LobbyStatus {
  const present = members.filter((p) => connected.has(p));
  const missing = members.filter((p) => !connected.has(p));
  return { members: [...members], present, missing, ready: members.length > 0 && missing.length === 0 };
}

export type StartPlayers = { ok: true; players: string[] } | { ok: false; code: 'waitingForPlayers' | 'notAllowed' };

/** Who takes part when Start (or Start now) is tapped. */
export function playersForStart(status: LobbyStatus, startNow: boolean): StartPlayers {
  if (status.present.length === 0) return { ok: false, code: 'notAllowed' };
  if (status.ready) return { ok: true, players: status.present };
  return startNow ? { ok: true, players: status.present } : { ok: false, code: 'waitingForPlayers' };
}
