import { Schema, type InferSchemaType } from 'mongoose';

/**
 * design.md Topic 4 + 9 — Seen (Sounds Fishy) and Asked (Enough About You), saved across nights,
 * in real and test nights. /admin can reset per player or everyone.
 */
export const SEEN_MODEL = 'Seen';
export const ASKED_MODEL = 'Asked';

export const SeenSchema = new Schema({
  player: { type: Schema.Types.ObjectId, ref: 'Player', required: true },
  card: { type: Schema.Types.ObjectId, ref: 'Card', required: true },
  seenAt: { type: Date, default: () => new Date() },
});
SeenSchema.index({ player: 1, card: 1 }, { unique: true });

export const AskedSchema = new Schema({
  /** The subject player the question was asked about. */
  subject: { type: Schema.Types.ObjectId, ref: 'Player', required: true },
  card: { type: Schema.Types.ObjectId, ref: 'Card', required: true },
  askedAt: { type: Date, default: () => new Date() },
});
AskedSchema.index({ subject: 1, card: 1 }, { unique: true });

export type SeenDoc = InferSchemaType<typeof SeenSchema>;
export type AskedDoc = InferSchemaType<typeof AskedSchema>;
