import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { GameKey } from '@board-batikh/shared';
import { Types, type Model } from 'mongoose';
import { GAME_MODEL, type GameDoc } from '../content/schemas/game.schema';
import { PLAYER_MODEL } from '../players/schemas/player.schema';
import { NIGHT_MODEL, type NightDoc } from './schemas/night.schema';

/**
 * Game history (design.md Topic 4, ux-ui.md scoreboard / End of night / /admin Nights).
 *  - All-time results come only from ENDED REAL nights (test nights are never kept).
 *  - Past wins point to the Game, so they show its CURRENT sticker.
 *  - A winner whose profile was deleted keeps the original reference and is shown as "Deleted player".
 *  - Night champion: derived from that night's wins (most wins; ties → all crowned); nothing stored.
 */

export const DELETED_PLAYER_LABEL = 'Deleted player';

export interface PlayerLabel {
  playerId: string;
  name: string;
  deleted: boolean;
}

export interface GameResultView {
  gameKey: GameKey;
  gameName: string;
  sticker: string | null;
  cancelled: boolean;
  teamName: string | null;
  winners: PlayerLabel[];
}

type GamePlayed = { game: Types.ObjectId; gameKey: string; winners: Types.ObjectId[]; cancelled?: boolean; teamName?: string | null };

/** Pure: the night champion(s) = most wins tonight; ties crowned together; nobody when no wins. */
export function nightChampions(gamesPlayed: { winners: unknown[]; cancelled?: boolean | null }[]): { players: string[]; wins: number } {
  const wins = new Map<string, number>();
  for (const g of gamesPlayed) {
    if (g.cancelled) continue;
    for (const w of new Set(g.winners.map(String))) wins.set(w, (wins.get(w) ?? 0) + 1);
  }
  const best = Math.max(0, ...wins.values());
  return { players: best > 0 ? [...wins].filter(([, n]) => n === best).map(([p]) => p) : [], wins: best };
}

@Injectable()
export class HistoryService {
  constructor(
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<unknown>,
    @InjectModel(GAME_MODEL) private readonly games: Model<GameDoc>,
  ) {}

  private async labels(ids: string[]): Promise<Map<string, PlayerLabel>> {
    const unique = [...new Set(ids)];
    const found = await this.players.find({ _id: { $in: unique.map((i) => new Types.ObjectId(i)) } }, { 'names.en': 1 }).lean<{ _id: Types.ObjectId; names: { en: string } }[]>();
    const byId = new Map(found.map((p) => [String(p._id), p.names.en]));
    return new Map(unique.map((id) => [id, { playerId: id, name: byId.get(id) ?? DELETED_PLAYER_LABEL, deleted: !byId.has(id) }]));
  }

  /** Summary of one night (also used for the End-night screen before a test night is deleted). */
  async nightSummary(nightId: string | Types.ObjectId): Promise<{ nightId: string; isTest: boolean; games: GameResultView[]; champions: PlayerLabel[]; championWins: number } | null> {
    const night = await this.nights.findById(nightId).lean<NightDoc & { gamesPlayed: GamePlayed[] }>();
    if (!night) return null;
    const games = await this.games.find({}, { key: 1, displayName: 1, sticker: 1 }).lean<{ _id: Types.ObjectId; key: GameKey; displayName: string; sticker: Types.ObjectId | null }[]>();
    const gameById = new Map(games.map((g) => [String(g._id), g]));
    const champion = nightChampions(night.gamesPlayed);
    const labels = await this.labels([...night.gamesPlayed.flatMap((g) => g.winners.map(String)), ...champion.players]);
    return {
      nightId: String(night._id),
      isTest: night.isTest,
      games: night.gamesPlayed.map((g) => {
        const game = gameById.get(String(g.game));
        return {
          gameKey: g.gameKey as GameKey,
          gameName: game?.displayName ?? g.gameKey,
          sticker: game?.sticker ? String(game.sticker) : null,
          cancelled: !!g.cancelled,
          teamName: g.teamName ?? null,
          winners: g.winners.map((w) => labels.get(String(w))!),
        };
      }),
      champions: champion.players.map((p) => labels.get(p)!),
      championWins: champion.wins,
    };
  }

  /** Every game's display name and CURRENT sticker photo (scoreboards, menu). */
  async gameInfo(): Promise<{ key: GameKey; name: string; sticker: string | null }[]> {
    const games = await this.games.find({}, { key: 1, displayName: 1, sticker: 1 }).lean<{ key: GameKey; displayName: string; sticker: Types.ObjectId | null }[]>();
    return games.map((g) => ({ key: g.key, name: g.displayName, sticker: g.sticker ? String(g.sticker) : null }));
  }

  /** Number of ended REAL nights (All-time subtitle). */
  async realNightCount(): Promise<number> {
    return this.nights.countDocuments({ status: 'ended', isTest: false });
  }

  /** Ended REAL nights, newest first. */
  async realNights(): Promise<{ nightId: string; date: Date; endedAt: Date | null; games: number }[]> {
    const rows = await this.nights.find({ status: 'ended', isTest: false }, { date: 1, endedAt: 1, gamesPlayed: 1 }).sort({ date: -1 }).lean<(NightDoc & { gamesPlayed: GamePlayed[] })[]>();
    return rows.map((n) => ({ nightId: String(n._id), date: n.date, endedAt: n.endedAt ?? null, games: n.gamesPlayed.length }));
  }

  /** All-time wins per player across ended real nights (cancelled games don't count). */
  async allTimeWins(): Promise<(PlayerLabel & { wins: number; byGame: Record<string, number> })[]> {
    const rows = await this.nights.find({ status: 'ended', isTest: false }, { gamesPlayed: 1 }).lean<{ gamesPlayed: GamePlayed[] }[]>();
    const totals = new Map<string, { wins: number; byGame: Record<string, number> }>();
    for (const n of rows) {
      for (const g of n.gamesPlayed) {
        if (g.cancelled) continue;
        for (const w of new Set(g.winners.map(String))) {
          const t = totals.get(w) ?? { wins: 0, byGame: {} };
          t.wins += 1;
          t.byGame[g.gameKey] = (t.byGame[g.gameKey] ?? 0) + 1;
          totals.set(w, t);
        }
      }
    }
    const labels = await this.labels([...totals.keys()]);
    return [...totals].map(([id, t]) => ({ ...labels.get(id)!, ...t })).sort((a, b) => b.wins - a.wins);
  }
}
