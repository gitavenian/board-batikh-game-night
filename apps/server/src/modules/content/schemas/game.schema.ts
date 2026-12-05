import { GAME_KEYS } from '@board-batikh/shared';
import { Schema, type InferSchemaType } from 'mongoose';

/** design.md Topic 9 — Game: one row per game (name + sticker). Rules live in code. */
export const GAME_MODEL = 'Game';

export const GameSchema = new Schema(
  {
    key: { type: String, enum: GAME_KEYS, required: true, unique: true },
    displayName: { type: String, required: true, trim: true },
    /** Sticker → Photo (512px WebP, transparency kept). Past wins always show the current sticker. */
    sticker: { type: Schema.Types.ObjectId, ref: 'Photo', default: null },
    stickerChangedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export type GameDoc = InferSchemaType<typeof GameSchema>;
