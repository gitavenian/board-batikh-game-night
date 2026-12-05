import { GAME_KEYS } from '@board-batikh/shared';
import { Schema, type InferSchemaType, type Types } from 'mongoose';

/** design.md Topic 4 + 9 — Night. Real nights kept forever; test nights deleted at End night. */
export const NIGHT_MODEL = 'Night';

const GamePlayedSchema = new Schema(
  {
    game: { type: Schema.Types.ObjectId, ref: 'Game', required: true },
    gameKey: { type: String, enum: GAME_KEYS, required: true },
    winners: { type: [{ type: Schema.Types.ObjectId, ref: 'Player' }], default: [] },
    /** Team wins (Wavelength) show the team name with all team avatars (ux-ui.md End of night). */
    teamName: { type: String, trim: true, default: null },
    cancelled: { type: Boolean, default: false },
    endedAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

GamePlayedSchema.pre('validate', function () {
  if (this.cancelled && this.winners.length > 0) this.invalidate('winners', 'A cancelled game has no winners');
  if (!this.cancelled && this.winners.length === 0) this.invalidate('winners', 'A finished game needs at least one winner');
});

export const NightSchema = new Schema(
  {
    date: { type: Date, required: true, default: () => new Date() },
    isTest: { type: Boolean, required: true },
    status: { type: String, enum: ['open', 'ended'], default: 'open' },
    /** Players in join order. */
    players: { type: [{ type: Schema.Types.ObjectId, ref: 'Player' }], default: [] },
    /** Rotating starter position (index into join order). */
    rotationIndex: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    gamesPlayed: { type: [GamePlayedSchema], default: [] },
    endedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

NightSchema.pre('validate', function () {
  const ids = this.players.map(String);
  if (new Set(ids).size !== ids.length) this.invalidate('players', 'A player can only join a night once');
  if (this.status === 'ended' && !this.endedAt) this.invalidate('endedAt', 'An ended night needs endedAt');
});

/** One night at a time (design.md Topic 1). */
NightSchema.index({ status: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });
NightSchema.index({ date: -1 });

export type NightDoc = InferSchemaType<typeof NightSchema> & { _id: Types.ObjectId };
