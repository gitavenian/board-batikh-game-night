import { PRONOUNS, type Pronoun } from '@board-batikh/shared';
import { Schema, type InferSchemaType, type Types } from 'mongoose';

/** design.md Topic 9 — Player. Delete cascade is deferred (IMPLEMENTATION_START.md). */
export const PLAYER_MODEL = 'Player';

export const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/** Optional Arabic/Armenian name: trimmed; empty or whitespace-only becomes null (one kind of "empty"). */
export function normalizeOptionalName(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return value; // let Mongoose report the wrong type
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

const NamesSchema = new Schema(
  {
    en: { type: String, required: [true, 'English name is required'], trim: true, minlength: 1, maxlength: 60 },
    ar: { type: String, trim: true, maxlength: 60, default: null, set: normalizeOptionalName },
    hy: { type: String, trim: true, maxlength: 60, default: null, set: normalizeOptionalName },
  },
  { _id: false },
);

export const PlayerSchema = new Schema(
  {
    names: { type: NamesSchema, required: true },
    /** Avatar → Photo (512px WebP). Optional: new players get a photo later. */
    photo: { type: Schema.Types.ObjectId, ref: 'Photo', default: null },
    // Stored uppercase (#aabbcc → #AABBCC) so "colour already used tonight" comparisons are exact.
    color: { type: String, required: true, uppercase: true, match: [HEX_COLOR, 'color must be #RRGGBB'] },
    pronoun: { type: String, enum: PRONOUNS, required: true },
    active: { type: Boolean, default: true },
    isAdmin: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: true } },
);

PlayerSchema.index({ 'names.en': 1 });
PlayerSchema.index({ active: 1 });

export type PlayerDoc = InferSchemaType<typeof PlayerSchema> & { _id: Types.ObjectId; pronoun: Pronoun };
