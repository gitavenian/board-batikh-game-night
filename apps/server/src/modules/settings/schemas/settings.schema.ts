import { Schema, type InferSchemaType } from 'mongoose';

/**
 * Global settings — exactly ONE record, fixed key "global" (enforced by the enum + unique index).
 *
 * championSticker: the Night champion sticker (→ Photo, kind "sticker"). The champion itself is NOT
 * stored anywhere: it is worked out from tonight's game wins (most wins; ties → all crowned together,
 * decisions.md). The champion is not a Game. Gameplay resets keep this record.
 */
export const SETTINGS_MODEL = 'Settings';
export const SETTINGS_COLLECTION = 'settings';
export const GLOBAL_SETTINGS_KEY = 'global';

export const SettingsSchema = new Schema(
  {
    key: { type: String, enum: [GLOBAL_SETTINGS_KEY], required: true, default: GLOBAL_SETTINGS_KEY, unique: true },
    championSticker: { type: Schema.Types.ObjectId, ref: 'Photo', default: null },
    championStickerChangedAt: { type: Date, default: null },
    /**
     * Avoid repeating cards shown in the last N playthroughs of the same mini-game (approved
     * 2026-12-08: default 3, configurable; 0 = only the no-repeat-within-a-playthrough rule).
     * Absent in older records → the default applies on read; nothing is written.
     */
    repetitionAvoidPlaythroughs: { type: Number, default: 3, min: 0, max: 20, validate: { validator: Number.isInteger, message: 'must be a whole number' } },
  },
  { timestamps: true, collection: SETTINGS_COLLECTION },
);

export type SettingsDoc = InferSchemaType<typeof SettingsSchema>;
