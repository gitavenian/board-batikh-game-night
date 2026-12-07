import { GAME_KEYS } from '@board-batikh/shared';
import { Schema, type InferSchemaType, type Model, type Types } from 'mongoose';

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
    /** Idempotency id of the recorded result (the game run): recording it twice changes nothing. */
    resultId: { type: String, trim: true, default: null },
  },
  { _id: false },
);

/**
 * Ending in progress (decided 2026-12-08): written atomically when End night begins, with the final
 * real/test choice. The night stays status "open" (so the one-unfinished-night index still holds)
 * until the last step marks it ended (real) or deletes it (test).
 */
const EndingSchema = new Schema(
  {
    startedAt: { type: Date, required: true },
    isTest: { type: Boolean, required: true },
  },
  { _id: false },
);

GamePlayedSchema.pre('validate', function () {
  if (this.cancelled && this.winners.length > 0) this.invalidate('winners', 'A cancelled game has no winners');
  if (!this.cancelled && this.winners.length === 0) this.invalidate('winners', 'A finished game needs at least one winner');
  const ids = this.winners.map(String);
  if (new Set(ids).size !== ids.length) this.invalidate('winners', 'A player can only be listed once as a winner of a game');
  // Wavelength is a team game: a won Wavelength entry carries the (required) team name; no other
  // game has teams, and a cancelled game has no winning team (decisions.md Wavelength, ux-ui.md).
  if (this.gameKey === 'wavelength' && !this.cancelled && !this.teamName) this.invalidate('teamName', 'A won Wavelength game needs the winning team name');
  if ((this.gameKey !== 'wavelength' || this.cancelled) && this.teamName) this.invalidate('teamName', 'Only a won Wavelength game has a team name');
});

export const NightSchema = new Schema(
  {
    date: { type: Date, required: true, default: () => new Date() },
    isTest: { type: Boolean, required: true },
    status: { type: String, enum: ['open', 'ended'], default: 'open' },
    /** MEMBERS in join order: everyone who joined tonight. Never removed (history, join order, wins). */
    players: { type: [{ type: Schema.Types.ObjectId, ref: 'Player' }], default: [] },
    /** Members who left / were removed from tonight → no longer ACTIVE (rejoining removes them here). */
    departed: { type: [{ type: Schema.Types.ObjectId, ref: 'Player' }], default: [] },
    /** Departed members who were KICKED FROM TONIGHT: returning needs host approval (2026-12-08). */
    kicked: { type: [{ type: Schema.Types.ObjectId, ref: 'Player' }], default: [] },
    /** Rotating starter position (index into join order). */
    rotationIndex: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    gamesPlayed: { type: [GamePlayedSchema], default: [] },
    endedAt: { type: Date, default: null },
    ending: { type: EndingSchema, default: null },
  },
  { timestamps: true },
);

NightSchema.pre('validate', function () {
  const ids = this.players.map(String);
  if (new Set(ids).size !== ids.length) this.invalidate('players', 'A player can only join a night once');
  if (this.status === 'ended' && !this.endedAt) this.invalidate('endedAt', 'An ended night needs endedAt');
  if (this.status === 'open' && this.endedAt) this.invalidate('endedAt', 'An open night has no endedAt');
  if (this.status === 'ended' && this.ending) this.invalidate('ending', 'An ended night has no ending marker');
  const members = new Set(ids);
  const departed = this.departed.map(String);
  if (new Set(departed).size !== departed.length) this.invalidate('departed', 'A player can only be listed once as departed');
  if (departed.some((id) => !members.has(id))) this.invalidate('departed', 'Only members of the night can depart');
  const kicked = this.kicked.map(String);
  if (new Set(kicked).size !== kicked.length || kicked.some((id) => !departed.includes(id))) this.invalidate('kicked', 'Kicked players must be departed members, listed once');
  this.gamesPlayed.forEach((g, i) => {
    if (g.winners.some((w) => !members.has(String(w)))) this.invalidate(`gamesPlayed.${i}.winners`, 'Winners must be members of the night');
  });
  const results = this.gamesPlayed.map((g) => g.resultId).filter((r): r is string => !!r);
  if (new Set(results).size !== results.length) this.invalidate('gamesPlayed', 'A result can only be recorded once');
});

/**
 * Reference checks (run only on a connected database, i.e. on every real write):
 *  - every game played points to an existing Game whose key matches gameKey (history keeps the
 *    Game _id, so past wins always show the CURRENT sticker);
 *  - while the night is OPEN, its players and winners must exist. Ended nights are history: how a
 *    deleted player appears there is a pending decision, so they are not re-checked here.
 */
NightSchema.pre('validate', async function () {
  const db = (this.constructor as Model<unknown>).db;
  if (db.readyState !== 1) return;
  if (this.gamesPlayed.length) {
    const games = await db.collection('games').find({ _id: { $in: this.gamesPlayed.map((g) => g.game) } }, { projection: { key: 1 } }).toArray();
    const keyById = new Map(games.map((g) => [String(g._id), String(g.key)]));
    this.gamesPlayed.forEach((g, i) => {
      const key = keyById.get(String(g.game));
      if (!key) this.invalidate(`gamesPlayed.${i}.game`, 'Game does not exist');
      else if (key !== g.gameKey) this.invalidate(`gamesPlayed.${i}.gameKey`, `gameKey must match the Game ("${key}")`);
    });
  }
  if (this.status === 'open') {
    const referenced = [...new Set([...this.players, ...this.gamesPlayed.flatMap((g) => g.winners)].map(String))];
    if (referenced.length) {
      const found = new Set((await db.collection('players').find({ _id: { $in: [...this.players, ...this.gamesPlayed.flatMap((g) => g.winners)] } }, { projection: { _id: 1 } }).toArray()).map((p) => String(p._id)));
      const missing = referenced.filter((id) => !found.has(id));
      if (missing.length) this.invalidate('players', `Unknown player(s): ${missing.join(', ')}`);
    }
  }
});

/** One night at a time (design.md Topic 1). */
NightSchema.index({ status: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });
NightSchema.index({ date: -1 });

export type NightDoc = InferSchemaType<typeof NightSchema> & { _id: Types.ObjectId };
