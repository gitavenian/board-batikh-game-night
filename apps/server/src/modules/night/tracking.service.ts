import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { ASKED_MODEL, SEEN_MODEL, type AskedDoc, type SeenDoc } from '../content/schemas/seen-asked.schema';

/**
 * Seen (Sounds Fishy) and Asked (Enough About You) tracking — decisions.md §9 / §13, design.md Topic 4.
 * Saved in real AND test nights. Duplicate marks are harmless (unique indexes; duplicates ignored).
 *
 *  - Sounds Fishy: the question the Guesser PICKED is marked Seen for EVERYONE playing; the
 *    unpicked option is not marked. A question is offered only if the current Guesser hasn't seen
 *    it; tiebreak questions must be unseen by ALL tied players.
 *  - Enough About You: questions are tracked per SUBJECT (asked about that player).
 *
 * The general repetition policy and personalization restrictions are NOT implemented here
 * (separate, later task — their interaction with these histories must be reconciled first).
 */

const oid = (id: string | Types.ObjectId) => (typeof id === 'string' ? new Types.ObjectId(id) : id);
const isDuplicateOnly = (error: unknown) => {
  const e = error as { code?: number; writeErrors?: { code?: number; err?: { code?: number } }[] };
  if (e.code === 11000 && !e.writeErrors) return true;
  return !!e.writeErrors?.length && e.writeErrors.every((w) => (w.code ?? w.err?.code) === 11000);
};

@Injectable()
export class TrackingService {
  constructor(
    @InjectModel(SEEN_MODEL) private readonly seen: Model<SeenDoc>,
    @InjectModel(ASKED_MODEL) private readonly asked: Model<AskedDoc>,
  ) {}

  /** Sounds Fishy: mark the PICKED question as seen by everyone playing (Guesser included). */
  async markSeen(cardId: string | Types.ObjectId, playersInGame: (string | Types.ObjectId)[]): Promise<{ added: number }> {
    const card = oid(cardId);
    const players = [...new Set(playersInGame.map(String))].map(oid);
    if (!players.length) return { added: 0 };
    const before = await this.seen.countDocuments({ card, player: { $in: players } });
    try {
      await this.seen.insertMany(
        players.map((player) => ({ player, card })),
        { ordered: false },
      );
    } catch (error) {
      if (!isDuplicateOnly(error)) throw error;
    }
    return { added: (await this.seen.countDocuments({ card, player: { $in: players } })) - before };
  }

  /** Enough About You: mark a question as asked about this subject. */
  async markAsked(cardId: string | Types.ObjectId, subjectId: string | Types.ObjectId): Promise<{ added: boolean }> {
    try {
      await this.asked.create({ subject: oid(subjectId), card: oid(cardId) });
      return { added: true };
    } catch (error) {
      if (isDuplicateOnly(error)) return { added: false };
      throw error;
    }
  }

  /** Candidates none of `players` has seen (Guesser: [guesser]; tiebreak: all tied players). */
  async unseenBy(players: (string | Types.ObjectId)[], cardIds: (string | Types.ObjectId)[]): Promise<string[]> {
    const seen = new Set((await this.seen.find({ player: { $in: players.map(oid) }, card: { $in: cardIds.map(oid) } }, { card: 1 }).lean()).map((s) => String(s.card)));
    return cardIds.map(String).filter((c) => !seen.has(c));
  }

  /** Candidates not yet asked about this subject. */
  async unaskedAbout(subjectId: string | Types.ObjectId, cardIds: (string | Types.ObjectId)[]): Promise<string[]> {
    const asked = new Set((await this.asked.find({ subject: oid(subjectId), card: { $in: cardIds.map(oid) } }, { card: 1 }).lean()).map((a) => String(a.card)));
    return cardIds.map(String).filter((c) => !asked.has(c));
  }

  /** /admin reset per player, or for everyone (no player given). */
  async resetSeen(playerId?: string | Types.ObjectId): Promise<number> {
    return (await this.seen.deleteMany(playerId ? { player: oid(playerId) } : {})).deletedCount;
  }

  async resetAsked(subjectId?: string | Types.ObjectId): Promise<number> {
    return (await this.asked.deleteMany(subjectId ? { subject: oid(subjectId) } : {})).deletedCount;
  }
}
