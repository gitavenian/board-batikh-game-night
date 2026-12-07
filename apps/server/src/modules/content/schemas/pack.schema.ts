import { GAME_KEYS, LANGUAGES, PACK_KINDS } from '@board-batikh/shared';
import { Schema, type InferSchemaType, type Types } from 'mongoose';

/**
 * design.md Dataset — Pack = game + language + style ("CAH - English - Dark").
 * Meme photo packs have no language (kind = 'photos').
 */
export const PACK_MODEL = 'Pack';

export const PackSchema = new Schema(
  {
    game: { type: String, enum: GAME_KEYS, required: true },
    kind: { type: String, enum: PACK_KINDS, default: 'cards' },
    language: { type: String, enum: [...LANGUAGES, null], default: null },
    style: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true, unique: true },
    /**
     * Credit and licence of licensed sources, stored separately (approved 2026-12-07), e.g. CAH Classic:
     * credit "Cards Against Humanity LLC", license "CC BY-NC-SA 2.0". The CAH intro shows
     * "Cards Against Humanity LLC · CC BY-NC-SA 2.0" when Classic is selected.
     */
    credit: { type: String, trim: true, default: null },
    license: { type: String, trim: true, default: null },
    enabled: { type: Boolean, default: true },
  },
  { timestamps: true },
);

PackSchema.pre('validate', function () {
  if (this.game === 'hues') this.invalidate('game', 'Hues and Cues has no content packs');
  if (this.kind === 'photos') {
    if (this.game !== 'meme') this.invalidate('kind', 'Only What Do You Meme has photo packs');
    if (this.language) this.invalidate('language', 'Photo packs have no language');
  } else if (!this.language) {
    this.invalidate('language', 'Card packs need a language');
  }
});

PackSchema.index({ game: 1, enabled: 1 });

export type PackDoc = InferSchemaType<typeof PackSchema> & { _id: Types.ObjectId };
