import type { PublicPlayer } from '@board-batikh/shared';

/** Public lobby / menu state in every `view` (server-authoritative; never secrets). */
export interface PlayedInfo {
  cancelled: boolean;
  winners: { id: string; name: string; color: string; photoUrl: string | null }[];
}
export interface LobbyInfo {
  ready: boolean;
  missing: string[];
  notJoinedYet: number;
  isTest?: boolean;
  /** Game keys whose implementation exists (the others show "Coming soon"). */
  games?: string[];
  menuOpen?: boolean;
  played?: Record<string, PlayedInfo>;
  /** Games recorded tonight (End night confirmation). */
  gamesTonight?: number;
  /** Tiles that are the synthetic TEST game (synthetic test environment only). */
  testGames?: string[];
}

export interface ScorePlayer {
  playerId: string;
  name: string;
  color: string;
  photoUrl: string | null;
  deleted?: boolean;
}
export interface ScoreRow extends ScorePlayer {
  rank: number;
  wins: number;
  stickers: { gameKey: string; count: number }[];
}
export interface ScoreboardView {
  tab: 'tonight' | 'allTime';
  gamesTonight?: number;
  nights?: number;
  games: Record<string, { name: string; stickerUrl: string | null }>;
  rows: ScoreRow[];
  noWins: ScorePlayer[];
}

export interface SetupInfo {
  game: string;
  owner: string;
  ownerConnected: boolean;
}

export interface MenuGameView {
  lobby?: LobbyInfo;
  scoreboard?: ScoreboardView | null;
  setup?: SetupInfo | null;
}

export type { PublicPlayer };
