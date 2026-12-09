import { GAME_DISPLAY_NAMES, GAME_KEYS, type GameKey } from '@board-batikh/shared';
import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { GAME_MODEL, type GameDoc } from '../content/schemas/game.schema';
import type { GameModule } from '../engine/contract';
import { GAME_MODULES } from '../gameplay/gameplay.module';
import { HistoryService, nightChampions } from '../night/history.service';
import { NIGHT_MODEL, type NightDoc } from '../night/schemas/night.schema';
import { PhotoProcessingError, processImage } from '../photos/image-processing';
import { PhotoUrlSigner } from '../photos/photo-urls';
import { PHOTO_MODEL } from '../photos/schemas/photo.schema';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
import { GLOBAL_SETTINGS_KEY, SETTINGS_MODEL, type SettingsDoc } from '../settings/schemas/settings.schema';
import { staleEdit } from './admin-common';

type GamePlayed = { game: Types.ObjectId; gameKey: string; winners: Types.ObjectId[]; teamName?: string | null; cancelled?: boolean | null; endedAt?: Date | null };
type Label = { id: string; name: string; color: string | null; photoUrl: string | null; deleted: boolean };

/** Dense ranking (owner 2026-12-09): 3, 2, 2, 1 → 1, 2, 2, 3. */
export function denseRanks(values: number[]): number[] {
  const distinct = [...new Set(values)].sort((a, b) => b - a);
  return values.map((v) => distinct.indexOf(v) + 1);
}

/**
 * /admin Games & stickers + Nights (approved design; decisions 2026-12-07/08/09).
 * One sticker per game — changing it changes every past win (records point to the Game). The Night
 * champion sticker lives in the global Settings. Old sticker Photos are kept (no automatic deletion).
 * Game rules + setup defaults live in each game's code module (chosen on the setup phone each time);
 * /admin shows them read-only once that game's module exists — no invented settings.
 */
@Injectable()
export class AdminGamesService {
  constructor(
    @InjectModel(GAME_MODEL) private readonly games: Model<GameDoc>,
    @InjectModel(SETTINGS_MODEL) private readonly settings: Model<SettingsDoc>,
    @InjectModel(PHOTO_MODEL) private readonly photos: Model<unknown>,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
    private readonly history: HistoryService,
    private readonly signer: PhotoUrlSigner,
    @Optional() @Inject(GAME_MODULES) private readonly modules: GameModule[] = [],
  ) {}

  private async labels(ids: string[]): Promise<Map<string, Label>> {
    const found = await this.players.find({ _id: { $in: [...new Set(ids)].map((i) => new Types.ObjectId(i)) } }, { names: 1, color: 1, photo: 1 }).lean<PlayerDoc[]>();
    const byId = new Map(found.map((p) => [String(p._id), p]));
    return new Map(
      ids.map((id) => {
        const p = byId.get(id);
        return [id, p ? { id, name: p.names.en, color: p.color, photoUrl: p.photo ? this.signer.url(String(p.photo)) : null, deleted: false } : { id, name: 'Deleted player', color: null, photoUrl: null, deleted: true }];
      }),
    );
  }

  async overview() {
    const games = await this.games.find({}, { key: 1, displayName: 1, sticker: 1, updatedAt: 1, createdAt: 1 }).lean<(GameDoc & { _id: Types.ObjectId; updatedAt?: Date })[]>();
    const nights = await this.nights.find({ status: 'ended', isTest: false }, { gamesPlayed: 1 }).lean<{ gamesPlayed: GamePlayed[] }[]>();
    const gamesWon = new Map<string, number>();
    for (const n of nights) for (const g of n.gamesPlayed) if (!g.cancelled && g.winners.length) gamesWon.set(g.gameKey, (gamesWon.get(g.gameKey) ?? 0) + 1);
    const settings = await this.settings.findOne({ key: GLOBAL_SETTINGS_KEY }).lean<SettingsDoc & { updatedAt?: Date }>();
    const wins = await this.history.allTimeWins();
    const labels = await this.labels(wins.map((w) => w.playerId));
    const byKey = new Map(games.map((g) => [g.key, g]));
    return {
      games: GAME_KEYS.map((key) => {
        const g = byKey.get(key);
        const mod = this.modules.find((m) => m.key === key);
        return { key, name: g?.displayName ?? GAME_DISPLAY_NAMES[key], stickerUrl: g?.sticker ? this.signer.url(String(g.sticker)) : null, gamesWon: gamesWon.get(key) ?? 0, settings: mod?.settingsSpec ?? null, updatedAt: (g?.updatedAt ?? new Date(0)).toISOString() };
      }),
      champion: { stickerUrl: settings?.championSticker ? this.signer.url(String(settings.championSticker)) : null },
      repetition: { avoidPlaythroughs: settings?.repetitionAvoidPlaythroughs ?? 3, min: 0, max: 20, default: 3, updatedAt: (settings?.updatedAt ?? new Date(0)).toISOString() },
      collections: wins
        .filter((w) => !labels.get(w.playerId)?.deleted)
        .sort((a, b) => b.wins - a.wins)
        .map((w) => ({ player: labels.get(w.playerId)!, wins: w.wins, stickers: GAME_KEYS.filter((k) => (w.byGame[k] ?? 0) > 0).map((k) => ({ gameKey: k, count: w.byGame[k]! })) })),
    };
  }

  private async sticker(bytes: Buffer): Promise<Types.ObjectId> {
    let processed;
    try {
      processed = await processImage(bytes, 'sticker');
    } catch (error) {
      if (error instanceof PhotoProcessingError) throw new BadRequestException({ code: error.code, message: error.message });
      throw error;
    }
    return ((await this.photos.create(processed)) as unknown as { _id: Types.ObjectId })._id;
  }

  async setGameSticker(key: GameKey, bytes: Buffer) {
    if (!(await this.games.exists({ key }))) throw new NotFoundException('Game not found');
    const photo = await this.sticker(bytes);
    await this.games.updateOne({ key }, { $set: { sticker: photo, stickerChangedAt: new Date() } });
    return this.overview();
  }

  async setChampionSticker(bytes: Buffer) {
    const photo = await this.sticker(bytes);
    await this.settings.updateOne({ key: GLOBAL_SETTINGS_KEY }, { $set: { championSticker: photo, championStickerChangedAt: new Date() } }, { upsert: true });
    return this.overview();
  }

  async setRepetition(value: number, expectedUpdatedAt: string) {
    const s = await this.settings.findOne({ key: GLOBAL_SETTINGS_KEY }).lean<SettingsDoc & { updatedAt?: Date }>();
    if (s && (s.updatedAt ?? new Date(0)).toISOString() !== expectedUpdatedAt) throw staleEdit();
    await this.settings.updateOne({ key: GLOBAL_SETTINGS_KEY }, { $set: { repetitionAvoidPlaythroughs: value } }, { upsert: true, runValidators: true });
    return this.overview();
  }

  // ───────────── Nights ─────────────

  /** Saved REAL nights only (test nights are deleted at End night), newest first. */
  async nights_() {
    const rows = await this.nights.find({ status: 'ended', isTest: false }, { date: 1, endedAt: 1, players: 1, gamesPlayed: 1 }).sort({ date: -1, _id: -1 }).lean<(NightDoc & { gamesPlayed: GamePlayed[] })[]>();
    const games = new Map((await this.games.find({}, { key: 1, displayName: 1, sticker: 1 }).lean<(GameDoc & { _id: Types.ObjectId })[]>()).map((g) => [String(g._id), g]));
    const ids = rows.flatMap((n) => [...n.players.map(String), ...n.gamesPlayed.flatMap((g) => g.winners.map(String))]);
    const labels = await this.labels(ids);
    return rows.map((n) => {
      const champs = nightChampions(n.gamesPlayed as never);
      return {
        id: String(n._id),
        date: n.date.toISOString(),
        players: n.players.map((p) => labels.get(String(p))!),
        games: n.gamesPlayed.map((g, i) => ({ n: i + 1, gameKey: g.gameKey, gameName: games.get(String(g.game))?.displayName ?? GAME_DISPLAY_NAMES[g.gameKey as GameKey] ?? g.gameKey, cancelled: !!g.cancelled, teamName: g.teamName ?? null, winners: g.winners.map((w) => labels.get(String(w))!) })),
        champions: champs.players.map((p) => labels.get(p)!).filter(Boolean),
        championWins: champs.wins,
      };
    });
  }

  /** CSV (owner 2026-12-09): one row per game played in each saved real night. */
  async nightsCsv(): Promise<string> {
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s;
    };
    const lines = [['Date', 'Game #', 'Game', 'Result', 'Winners', 'Team', 'Night champion(s)', 'Champion wins', 'Players'].join(',')];
    for (const n of await this.nights_()) {
      const date = n.date.slice(0, 10);
      const champs = n.champions.map((c) => c.name).join(' & ');
      const players = n.players.map((p) => p.name).join(' · ');
      if (!n.games.length) lines.push([date, '', '', 'No games', '', '', champs, n.championWins, players].map(esc).join(','));
      for (const g of n.games) lines.push([date, g.n, g.gameName, g.cancelled ? 'Cancelled' : 'Won', g.winners.map((w) => w.name).join(' & '), g.teamName ?? '', champs, n.championWins, players].map(esc).join(','));
    }
    return '﻿' + lines.join('\r\n') + '\r\n';
  }
}
