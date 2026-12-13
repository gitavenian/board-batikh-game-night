import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { GameKey } from '@board-batikh/shared';
import { Types, type Model } from 'mongoose';
import { NIGHT_MODEL, type NightDoc } from '../night/schemas/night.schema';
import { TrackingService } from '../night/tracking.service';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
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
 * saved LiveState) never duplicates or loses anything. Repetition, name history and Asked are kept
 * for real AND test nights. Sounds Fishy Seen in a TEST night (approved 2026-12-08) is kept only for
 * the one designated admin player (permanent id; none if the admin is missing or ambiguous) — every
 * other player's Seen history stays exactly as their real nights left it.
 */
@Injectable()
export class ContentHistoryService {
  constructor(
    @InjectModel(PLAYTHROUGH_MODEL) private readonly playthroughs: Model<PlaythroughDoc>,
    @InjectModel(CARD_SHOWN_MODEL) private readonly shown: Model<CardShownDoc>,
    @InjectModel(CARD_NAME_HISTORY_MODEL) private readonly names: Model<CardNameHistoryDoc>,
    private readonly tracking: TrackingService,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
  ) {}

  /**
   * Who may receive Seen marks from this playthrough: null = everyone (real night). A test night —
   * or a night that no longer exists (an ended test night is deleted) — keeps only the admin's.
   */
  private async seenAllowed(playthrough: string): Promise<Set<string> | null> {
    const pt = await this.playthroughs.findById(oid(playthrough), { night: 1 }).lean();
    const night = pt ? await this.nights.findById(pt.night, { isTest: 1 }).lean() : null;
    if (night && !night.isTest) return null;
    const admins = await this.players.find({ isAdmin: true }, { _id: 1 }).limit(2).lean();
    return new Set(admins.length === 1 ? [String(admins[0]!._id)] : []);
  }

  /** Quiplash Seen: the admin player only, and only when the playthrough's night is (or was) a Test Night. */
  private async quiplashSeenAllowed(playthrough: string): Promise<Set<string>> {
    const allowed = await this.seenAllowed(playthrough);
    return allowed ?? new Set(); // null = a real night → nobody
  }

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
    if (deck.seenAdded.length) {
      // Quiplash (owner-approved category): Seen ONLY for the designated admin player and ONLY in Test Nights —
      // never in a Real Night, never for anyone else. Sounds Fishy: everyone in real nights, admin-only in test nights.
      // Wavelength warm-ups (owner-approved category): same as Quiplash — admin only, Test Nights only.
      const allowed = input.game === 'quiplash' || input.game === 'wavelength' ? await this.quiplashSeenAllowed(input.playthrough) : await this.seenAllowed(input.playthrough);
      for (const s of deck.seenAdded) await this.tracking.markSeen(s.card, allowed ? s.players.filter((p) => allowed.has(String(p))) : s.players);
    }
    for (const a of deck.askedAdded) await this.tracking.markAsked(a.card, a.subject);
  }
}
