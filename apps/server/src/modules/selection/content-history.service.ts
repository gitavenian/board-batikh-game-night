import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { GameKey } from '@board-batikh/shared';
import { Types, type Model } from 'mongoose';
import { TrackingService } from '../night/tracking.service';
import { CARD_NAME_HISTORY_MODEL, CARD_SHOWN_MODEL, PLAYTHROUGH_MODEL, type CardNameHistoryDoc, type CardShownDoc, type PlaythroughDoc } from './schemas/history.schema';
import type { DeckState } from './types';

const oid = (id: string | Types.ObjectId) => (typeof id === 'string' ? new Types.ObjectId(id) : id);
const isDuplicate = (e: unknown) => {
  const err = e as { code?: number; writeErrors?: { code?: number; err?: { code?: number } }[] };
  if (err.code === 11000 && !err.writeErrors) return true;
  return !!err.writeErrors?.length && err.writeErrors.every((w) => (w.code ?? w.err?.code) === 11000);
};

/**
 * Persists the general repetition history and the strict Seen/Asked marks recorded in a deck.
 * Every write is IDEMPOTENT, so persisting the same deck state again (e.g. after a crash, from the
 * saved LiveState) never duplicates or loses anything. Kept for real AND test nights.
 */
@Injectable()
export class ContentHistoryService {
  constructor(
    @InjectModel(PLAYTHROUGH_MODEL) private readonly playthroughs: Model<PlaythroughDoc>,
    @InjectModel(CARD_SHOWN_MODEL) private readonly shown: Model<CardShownDoc>,
    @InjectModel(CARD_NAME_HISTORY_MODEL) private readonly names: Model<CardNameHistoryDoc>,
    private readonly tracking: TrackingService,
  ) {}

  /** The id may be pre-allocated (the snapshot is built before the playthrough is recorded). */
  async startPlaythrough(input: { game: GameKey; night: string; players: string[]; id?: string }): Promise<string> {
    const doc = await this.playthroughs.create({ ...(input.id ? { _id: oid(input.id) } : {}), game: input.game, night: oid(input.night), players: input.players.map(oid) });
    return String(doc._id);
  }

  async endPlaythrough(id: string): Promise<void> {
    await this.playthroughs.updateOne({ _id: oid(id), endedAt: null }, { $set: { endedAt: new Date() } });
  }

  /** Cards shown in the previous `n` playthroughs of this game (excluding `current`). */
  async recentShown(game: GameKey, n: number, current: string): Promise<string[]> {
    if (n <= 0) return [];
    const recent = await this.playthroughs.find({ game, _id: { $ne: oid(current) } }, { _id: 1 }).sort({ startedAt: -1 }).limit(n).lean();
    if (!recent.length) return [];
    return [...new Set((await this.shown.find({ playthrough: { $in: recent.map((r) => r._id) } }, { card: 1 }).lean()).map((s) => String(s.card)))];
  }

  /** Cards shown in earlier playthroughs of this game in the same night. */
  async shownTonight(game: GameKey, night: string, current: string): Promise<string[]> {
    const earlier = await this.playthroughs.find({ game, night: oid(night), _id: { $ne: oid(current) } }, { _id: 1 }).lean();
    if (!earlier.length) return [];
    return [...new Set((await this.shown.find({ playthrough: { $in: earlier.map((r) => r._id) } }, { card: 1 }).lean()).map((s) => String(s.card)))];
  }

  async nameHistory(cards: string[]): Promise<Record<string, string[]>> {
    const docs = await this.names.find({ card: { $in: cards.map(oid) } }, { card: 1, combos: 1 }).lean();
    return Object.fromEntries(docs.map((d) => [String(d.card), d.combos]));
  }

  /**
   * Writes what the deck recorded (idempotent): shown cards, name combinations (a card whose
   * combinations were exhausted restarts its history), Sounds Fishy Seen and EAY Asked.
   */
  async persistDeck(input: { playthrough: string; game: GameKey; deck: DeckState; storedNameHistory: Record<string, string[]> }): Promise<void> {
    const { deck } = input;
    if (deck.shown.length) {
      try {
        await this.shown.insertMany(
          deck.shown.map((card) => ({ playthrough: oid(input.playthrough), card: oid(card), game: input.game })),
          { ordered: false },
        );
      } catch (e) {
        if (!isDuplicate(e)) throw e;
      }
    }
    for (const [card, used] of Object.entries(deck.namesUsed)) {
      const base = deck.namesReset.includes(card) ? [] : (input.storedNameHistory[card] ?? []);
      const combos = [...new Set([...base, ...used])];
      await this.names.updateOne({ card: oid(card) }, { $set: { combos } }, { upsert: true });
    }
    for (const s of deck.seenAdded) await this.tracking.markSeen(s.card, s.players);
    for (const a of deck.askedAdded) await this.tracking.markAsked(a.card, a.subject);
  }
}
