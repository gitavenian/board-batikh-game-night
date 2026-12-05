import { CAH_TONES, FILL_TIMINGS, GAME_KEYS, type GameKey } from '@board-batikh/shared';
import { Schema, type InferSchemaType, type Types } from 'mongoose';
import { CARD_ID_PATTERN, cahPickFor, validateCardFields } from '../card-rules';

/**
 * design.md Dataset — Card. Identity = (pack, cardId), e.g. EG-B001. Fields depend on the card type.
 * `game` is denormalized from the pack for validation and queries.
 */
export const CARD_MODEL = 'Card';

/** Saved Arabic translation of an English card's text fields (design.md "Arabic translation"). */
const TranslationSchema = new Schema(
  {
    text: { type: String, trim: true },
    safetyQuips: { type: [String], default: undefined },
    answer: { type: String, trim: true },
    leftEnd: { type: String, trim: true },
    rightEnd: { type: String, trim: true },
    clue: { type: String, trim: true },
    status: { type: String, enum: ['pending', 'auto', 'edited'], default: 'pending' },
  },
  { _id: false },
);

export const CardSchema = new Schema(
  {
    cardId: { type: String, required: true, trim: true, match: [CARD_ID_PATTERN, 'card ID must look like EG-B001'] },
    pack: { type: Schema.Types.ObjectId, ref: 'Pack', required: true },
    game: { type: String, enum: GAME_KEYS, required: true },
    cardType: { type: String, required: true },
    text: { type: String, trim: true, default: null },
    pick: { type: Number, default: null },
    safetyQuips: { type: [String], default: undefined },
    answer: { type: String, trim: true, default: null },
    leftEnd: { type: String, trim: true, default: null },
    rightEnd: { type: String, trim: true, default: null },
    clue: { type: String, trim: true, default: null },
    targetPercent: { type: Number, default: null },
    photo: { type: Schema.Types.ObjectId, ref: 'Photo', default: null },
    /** CAH only. Data only — never displayed on a card. */
    tone: { type: String, enum: [...CAH_TONES, null], default: null },
    /** Hand cards: fill {player} when dealt (default) or at reveal. */
    fillTiming: { type: String, enum: [...FILL_TIMINGS, null], default: null },
    translationAr: { type: TranslationSchema, default: null },
    enabled: { type: Boolean, default: true },
  },
  { timestamps: true },
);

CardSchema.pre('validate', function () {
  if (this.game === 'cah' && this.cardType === 'black' && typeof this.text === 'string' && this.pick == null) {
    this.pick = cahPickFor(this.text);
  }
  const issues = validateCardFields(this.game as GameKey, this.cardType, {
    text: this.text,
    safetyQuips: this.safetyQuips,
    answer: this.answer,
    leftEnd: this.leftEnd,
    rightEnd: this.rightEnd,
    clue: this.clue,
    targetPercent: this.targetPercent,
    photo: this.photo,
    tone: this.tone,
    fillTiming: this.fillTiming,
    pick: this.pick,
  });
  for (const issue of issues) this.invalidate(issue.field, issue.message);
});

/** Card IDs are unique per pack (safe card identity scoped by pack). */
CardSchema.index({ pack: 1, cardId: 1 }, { unique: true });
CardSchema.index({ game: 1, cardType: 1, enabled: 1 });

export type CardDoc = InferSchemaType<typeof CardSchema> & { _id: Types.ObjectId };
