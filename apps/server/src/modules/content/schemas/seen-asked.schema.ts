import { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';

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

/**
 * Reference checks on every real write: the player exists and the card is the right kind —
 * Seen → a Sounds Fishy question or a Quiplash prompt (owner-only Test Night Seen, 2026-12-12); Asked → an Enough About You QUESTION (help topics are not asked
 * about a subject). Skipped when not connected (pure validation).
 */
function referenceCheck(playerField: 'player' | 'subject', kinds: { game: string; cardType: string }[], label: string) {
  return async function (this: InstanceType<Model<{ card: unknown; player?: unknown; subject?: unknown }>>) {
    const db = (this.constructor as Model<unknown>).db;
    if (db.readyState !== 1) return;
    const card = await db.collection('cards').findOne({ _id: this.get('card') as Types.ObjectId }, { projection: { game: 1, cardType: 1 } });
    if (!card) this.invalidate('card', 'Card does not exist');
    else if (!kinds.some((k) => k.game === card.game && k.cardType === card.cardType)) this.invalidate('card', `Must be a ${label} card`);
    if (!(await db.collection('players').countDocuments({ _id: this.get(playerField) as Types.ObjectId }, { limit: 1 }))) this.invalidate(playerField, 'Player does not exist');
  };
}
SeenSchema.pre('validate', referenceCheck('player', [{ game: 'fishy', cardType: 'question' }, { game: 'quiplash', cardType: 'prompt' }, { game: 'wavelength', cardType: 'warmup' }], 'Sounds Fishy question, Quiplash prompt or Wavelength warm-up'));
AskedSchema.pre('validate', referenceCheck('subject', [{ game: 'eay', cardType: 'question' }], 'Enough About You question'));

export type SeenDoc = InferSchemaType<typeof SeenSchema>;
export type AskedDoc = InferSchemaType<typeof AskedSchema>;
