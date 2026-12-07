import { Schema, type InferSchemaType } from 'mongoose';

/**
 * design.md Topic 9 — LiveState: the whole running night + current game, one document,
 * overwritten after every action (crash resume). Cleared at End night. Server-only.
 */
export const LIVE_STATE_MODEL = 'LiveState';
export const LIVE_STATE_KEY = 'current';

export const LiveStateSchema = new Schema(
  {
    key: { type: String, default: LIVE_STATE_KEY, enum: [LIVE_STATE_KEY], unique: true },
    night: { type: Schema.Types.ObjectId, ref: 'Night', required: true },
    /** Incremented on every save; used to detect lost/out-of-order writes. */
    version: { type: Number, required: true, min: 0, validate: { validator: Number.isInteger, message: 'version must be a whole number' } },
    /** Serialized engine state (phase, scores, hands, secrets, drafts, timer remaining, popups…). */
    state: { type: Schema.Types.Mixed, required: true },
    savedAt: { type: Date, default: () => new Date() },
  },
  { minimize: false },
);

export type LiveStateDoc = InferSchemaType<typeof LiveStateSchema>;
