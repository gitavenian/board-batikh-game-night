import { GAME_KEYS, type GameKey } from '@board-batikh/shared';

/**
 * Lobby scoreboard rows (ux-ui.md "Lobby scoreboard"): players ranked by wins; ties share the same
 * rank (DENSE ranking, owner 2026-12-09: wins 3, 2, 2, 1 → #1, #2, #2, #3);
 * players without wins go to one "No wins yet" line, alphabetically. Stickers = one per game won,
 * with a count (×2 when the same game was won twice), in the menu's game order.
 */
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
  stickers: { gameKey: GameKey; count: number }[];
}

export function buildScoreRows(players: ScorePlayer[], winsByGame: Map<string, Record<string, number>>): { rows: ScoreRow[]; noWins: ScorePlayer[] } {
  const scored = players.map((p) => {
    const byGame = winsByGame.get(p.playerId) ?? {};
    const stickers = GAME_KEYS.filter((k) => (byGame[k] ?? 0) > 0).map((k) => ({ gameKey: k, count: byGame[k]! }));
    return { ...p, wins: stickers.reduce((n, s) => n + s.count, 0), stickers };
  });
  const withWins = scored.filter((p) => p.wins > 0).sort((a, b) => b.wins - a.wins || a.name.localeCompare(b.name));
  const distinct = [...new Set(withWins.map((p) => p.wins))]; // descending
  const rows = withWins.map((p) => ({ ...p, rank: 1 + distinct.indexOf(p.wins) }));
  const noWins = scored
    .filter((p) => p.wins === 0)
    .map(({ playerId, name, color, photoUrl, deleted }) => ({ playerId, name, color, photoUrl, ...(deleted ? { deleted } : {}) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { rows, noWins };
}

/** Wins per player per game from recorded results (cancelled games have no winners). */
export function tallyWins(results: { gameKey: string; winners: unknown[]; cancelled?: boolean | null }[]): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  for (const r of results) {
    if (r.cancelled) continue;
    for (const w of new Set(r.winners.map(String))) {
      const t = out.get(w) ?? {};
      t[r.gameKey] = (t[r.gameKey] ?? 0) + 1;
      out.set(w, t);
    }
  }
  return out;
}
