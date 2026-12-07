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

/** Optional stable player key (e.g. "alpha"): lowercase letters, digits, dashes. Identity for repeat imports. */
export const PLAYER_KEY = /^[a-z][a-z0-9-]{1,31}$/;

/** Empty or missing key → absent (not null), so any number of players can have no key. */
export function normalizePlayerKey(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') return value; // let Mongoose report the wrong type
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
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
    /**
     * Optional stable key (owner-approved 2026-12-07). MongoDB _id stays the primary identity;
     * the key only lets imports recognise an existing player. Unique among players that have one.
     */
    key: { type: String, set: normalizePlayerKey, match: [PLAYER_KEY, 'key must be lowercase letters, digits or dashes (2–32)'] },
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
/** Unique only where a key is set: players without a key never conflict with each other. */
PlayerSchema.index({ key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } });

export type PlayerDoc = InferSchemaType<typeof PlayerSchema> & { _id: Types.ObjectId; pronoun: Pronoun };
