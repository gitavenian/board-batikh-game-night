import { GAME_KEYS } from '@board-batikh/shared';
import { Schema, type InferSchemaType, type Types } from 'mongoose';

/**
 * General repetition history (approved 2026-12-08, decisions 1–3). Kept in real AND test nights;
 * a test night's deletion does not remove it. Strict Seen/Asked records live in their own
 * collections and are never touched by pool reshuffles.
 *
 *  - Playthrough: one play of one mini-game (Start → game over / End game). Repeats are avoided
 *    across the last N playthroughs of the same game (Settings.repetitionAvoidPlaythroughs, default 3).
 *  - CardShown: a card displayed in a playthrough (never repeated within it).
 *  - CardNameHistory: name combinations already used on a card (reset when exhausted).
 */
export const PLAYTHROUGH_MODEL = 'Playthrough';
export const CARD_SHOWN_MODEL = 'CardShown';
export const CARD_NAME_HISTORY_MODEL = 'CardNameHistory';

export const PlaythroughSchema = new Schema({
  game: { type: String, enum: GAME_KEYS, required: true },
  night: { type: Schema.Types.ObjectId, ref: 'Night', required: true },
  players: { type: [Schema.Types.ObjectId], ref: 'Player', default: [] },
  startedAt: { type: Date, required: true, default: () => new Date() },
  endedAt: { type: Date, default: null },
});
PlaythroughSchema.index({ game: 1, startedAt: -1 });
PlaythroughSchema.index({ night: 1, game: 1 });

export const CardShownSchema = new Schema({
  playthrough: { type: Schema.Types.ObjectId, ref: 'Playthrough', required: true },
  card: { type: Schema.Types.ObjectId, ref: 'Card', required: true },
  game: { type: String, enum: GAME_KEYS, required: true },
  shownAt: { type: Date, default: () => new Date() },
});
CardShownSchema.index({ playthrough: 1, card: 1 }, { unique: true });

export const CardNameHistorySchema = new Schema(
  {
    card: { type: Schema.Types.ObjectId, ref: 'Card', required: true },
    /** Slot-ordered player-id combinations ("id1,id2"). */
    combos: { type: [String], default: [] },
  },
  { timestamps: true },
);
CardNameHistorySchema.index({ card: 1 }, { unique: true });

export type PlaythroughDoc = InferSchemaType<typeof PlaythroughSchema> & { _id: Types.ObjectId };
export type CardShownDoc = InferSchemaType<typeof CardShownSchema> & { _id: Types.ObjectId };
export type CardNameHistoryDoc = InferSchemaType<typeof CardNameHistorySchema> & { _id: Types.ObjectId };
