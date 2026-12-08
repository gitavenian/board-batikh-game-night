import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Types, type Connection, type Model } from 'mongoose';
import { verifyBackupCurrent } from '../../database/backup';
import { CARD_MODEL, type CardDoc } from '../content/schemas/card.schema';
import { SEEN_MODEL, type SeenDoc } from '../content/schemas/seen-asked.schema';
import { NIGHT_MODEL, type NightDoc } from '../night/schemas/night.schema';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';

/**
 * Protected admin operations on Sounds Fishy Seen (approved 2026-12-08).
 *
 * The protected identity is the PERMANENT database identity of the designated admin player
 * (Player.isAdmin — at most one, decisions.md "Player identity"). No name, key or device token is
 * used. Exactly one admin player must exist, otherwise everything fails closed.
 *
 * Selective reset: removes every OTHER player's Seen records and keeps every Seen record of the
 * admin player. Never touches Asked, repetition history, profiles, content, photos, restrictions or
 * settings. Never runs automatically (not at End night, not for test nights).
 * Apply requires: no unfinished night · a verified, current backup · the preview's protected
 * identity and fingerprint (fails if either changed) · explicit confirmation of the database name.
 *
 * Mark known: the admin player's prepared/known questions count as seen by them (decisions.md §9:
 * "cards Shant writes, and cards he sees while testing, count as seen by Shant"). Additive only.
 */
export type SeenAdminBlocker = 'unfinishedNight' | 'noAdminPlayer' | 'multipleAdminPlayers';

export interface SelectiveResetPreview {
  ok: boolean;
  blockers: SeenAdminBlocker[];
  protectedPlayer: string | null;
  keep: number;
  remove: number;
  /** Players whose records would be removed. */
  affectedPlayers: number;
  fingerprint: string;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

@Injectable()
export class SeenAdminService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(SEEN_MODEL) private readonly seen: Model<SeenDoc>,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
    @InjectModel(CARD_MODEL) private readonly cards: Model<CardDoc>,
  ) {}

  /** The one designated admin player's permanent id, or a blocker (fail closed). */
  async protectedIdentity(): Promise<{ id: string } | { blocker: SeenAdminBlocker }> {
    const admins = await this.players.find({ isAdmin: true }, { _id: 1 }).limit(2).lean();
    if (admins.length === 0) return { blocker: 'noAdminPlayer' };
    if (admins.length > 1) return { blocker: 'multipleAdminPlayers' };
    return { id: String(admins[0]!._id) };
  }

  private async commonBlockers(): Promise<{ blockers: SeenAdminBlocker[]; protectedPlayer: string | null }> {
    const blockers: SeenAdminBlocker[] = [];
    if (await this.nights.exists({ status: 'open' })) blockers.push('unfinishedNight');
    const identity = await this.protectedIdentity();
    if ('blocker' in identity) blockers.push(identity.blocker);
    return { blockers, protectedPlayer: 'id' in identity ? identity.id : null };
  }

  /** READ-ONLY. */
  async previewSelectiveReset(): Promise<SelectiveResetPreview> {
    const { blockers, protectedPlayer } = await this.commonBlockers();
    if (!protectedPlayer) return { ok: false, blockers, protectedPlayer: null, keep: 0, remove: 0, affectedPlayers: 0, fingerprint: '' };
    const keeper = new Types.ObjectId(protectedPlayer);
    const removable = await this.seen.find({ player: { $ne: keeper } }, { _id: 1, player: 1 }).sort({ _id: 1 }).lean();
    const keep = await this.seen.countDocuments({ player: keeper });
    const fingerprint = sha(JSON.stringify([protectedPlayer, keep, removable.map((r) => String(r._id))]));
    return { ok: blockers.length === 0, blockers, protectedPlayer, keep, remove: removable.length, affectedPlayers: new Set(removable.map((r) => String(r.player))).size, fingerprint };
  }

  async applySelectiveReset(opts: { expectedProtectedPlayer: string; fingerprint: string; backupDir: string; confirmDatabase: string }): Promise<{ removed: number; kept: number }> {
    const database = this.connection.db!.databaseName;
    if (opts.confirmDatabase !== database) throw new Error('Selective Seen reset refused: the confirmation does not name the connected database');
    const preview = await this.previewSelectiveReset();
    if (preview.blockers.length) throw new Error(`Selective Seen reset refused: ${preview.blockers.join(', ')}`);
    if (preview.protectedPlayer !== opts.expectedProtectedPlayer) throw new Error('Selective Seen reset refused: the protected admin identity changed since the preview');
    if (preview.fingerprint !== opts.fingerprint) throw new Error('Selective Seen reset refused: Seen records changed since the preview');
    const backup = await verifyBackupCurrent(this.connection, opts.backupDir, ['seens', 'players']);
    if (!backup.ok) throw new Error(`Selective Seen reset refused: ${backup.reason}`);

    const keeper = new Types.ObjectId(preview.protectedPlayer);
    const result = await this.seen.deleteMany({ player: { $ne: keeper } });
    const kept = await this.seen.countDocuments({ player: keeper });
    if (kept !== preview.keep) throw new Error('Selective Seen reset: the protected player\'s records changed during the reset — check the backup');
    return { removed: result.deletedCount, kept };
  }

  /** READ-ONLY: which of these Sounds Fishy questions (game card IDs; default all) the admin player hasn't seen. */
  async previewMarkKnown(cardIds?: string[]): Promise<{ ok: boolean; blockers: SeenAdminBlocker[]; protectedPlayer: string | null; questions: number; toAdd: number; unknownIds: number; fingerprint: string }> {
    const { blockers, protectedPlayer } = await this.commonBlockers();
    const filter = { game: 'fishy' as const, cardType: 'question', ...(cardIds ? { cardId: { $in: cardIds } } : {}) };
    const questions = await this.cards.find(filter, { _id: 1, cardId: 1 }).sort({ _id: 1 }).lean();
    const unknownIds = cardIds ? cardIds.filter((id) => !questions.some((q) => q.cardId === id)).length : 0;
    if (!protectedPlayer) return { ok: false, blockers, protectedPlayer: null, questions: questions.length, toAdd: 0, unknownIds, fingerprint: '' };
    const already = new Set((await this.seen.find({ player: new Types.ObjectId(protectedPlayer), card: { $in: questions.map((q) => q._id) } }, { card: 1 }).lean()).map((s) => String(s.card)));
    const toAdd = questions.filter((q) => !already.has(String(q._id))).map((q) => String(q._id));
    return { ok: blockers.length === 0 && unknownIds === 0, blockers, protectedPlayer, questions: questions.length, toAdd: toAdd.length, unknownIds, fingerprint: sha(JSON.stringify([protectedPlayer, toAdd])) };
  }

  async applyMarkKnown(opts: { cardIds?: string[]; expectedProtectedPlayer: string; fingerprint: string; confirmDatabase: string }): Promise<{ added: number }> {
    if (opts.confirmDatabase !== this.connection.db!.databaseName) throw new Error('Mark known refused: the confirmation does not name the connected database');
    const preview = await this.previewMarkKnown(opts.cardIds);
    if (!preview.ok) throw new Error(`Mark known refused: ${[...preview.blockers, ...(preview.unknownIds ? ['unknownCardIds'] : [])].join(', ')}`);
    if (preview.protectedPlayer !== opts.expectedProtectedPlayer || preview.fingerprint !== opts.fingerprint) throw new Error('Mark known refused: changed since the preview');
    const filter = { game: 'fishy' as const, cardType: 'question', ...(opts.cardIds ? { cardId: { $in: opts.cardIds } } : {}) };
    const questions = await this.cards.find(filter, { _id: 1 }).lean();
    const player = new Types.ObjectId(preview.protectedPlayer);
    let added = 0;
    for (const q of questions) {
      const r = await this.seen.updateOne({ player, card: q._id }, { $setOnInsert: { player, card: q._id, seenAt: new Date() } }, { upsert: true });
      added += r.upsertedCount;
    }
    return { added };
  }
}
