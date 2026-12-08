import { GAME_KEYS } from '@board-batikh/shared';
import { Schema, type InferSchemaType, type Types } from 'mongoose';

/**
 * Private content restrictions (decisions.md §3; approved storage 2026-12-08, decision 6).
 * SERVER-ONLY: edited only through the protected admin services, never part of any view, export,
 * log line or client payload. Survive every gameplay reset.
 *
 * Kinds:
 *  - topic          → `players` are never named on, and never offered on their turn, cards with `topic`
 *  - cardTopic      → `card` belongs to `topics`
 *  - notNamed       → `players` are never named on `card` (the card stays usable with others)
 *  - notOnTurnOf    → `card` is never offered on these `players`' turns
 *  - onlyRecipients → `card` (a private suggestion) may only be delivered to `players`
 *  - pair           → the two `players` never appear together on a display naming exactly two people
 * `key` is the deterministic identity used by imports (re-running an import never duplicates).
 */
export const RESTRICTION_MODEL = 'Restriction';
export const RESTRICTION_KINDS = ['topic', 'cardTopic', 'notNamed', 'notOnTurnOf', 'onlyRecipients', 'pair'] as const;
export type RestrictionKind = (typeof RESTRICTION_KINDS)[number];
const CARD_KINDS: readonly string[] = ['cardTopic', 'notNamed', 'notOnTurnOf', 'onlyRecipients'];
const TOPIC = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const RestrictionSchema = new Schema(
  {
    key: { type: String, required: true, trim: true },
    kind: { type: String, enum: RESTRICTION_KINDS, required: true },
    topic: { type: String, default: null },
    topics: { type: [String], default: undefined },
    card: { type: Schema.Types.ObjectId, ref: 'Card', default: null },
    /** Card identity at import time — re-verified before use (game + card ID + exact text hash). */
    game: { type: String, enum: [...GAME_KEYS, null], default: null },
    cardId: { type: String, default: null },
    cardTextSha256: { type: String, default: null },
    players: { type: [Schema.Types.ObjectId], ref: 'Player', default: [] },
  },
  { timestamps: true },
);

RestrictionSchema.pre('validate', function () {
  const kind = this.kind as RestrictionKind;
  const players = (this.players ?? []).map(String);
  if (new Set(players).size !== players.length) this.invalidate('players', 'players must be distinct');
  if (CARD_KINDS.includes(kind)) {
    if (!this.card) this.invalidate('card', `${kind} needs a card`);
    if (!this.game || !this.cardId) this.invalidate('cardId', `${kind} needs the game and card ID`);
  } else if (this.card) this.invalidate('card', `${kind} has no card`);
  if (kind === 'topic' && !(typeof this.topic === 'string' && TOPIC.test(this.topic))) this.invalidate('topic', 'topic must be a lowercase slug');
  if (kind !== 'topic' && this.topic) this.invalidate('topic', `${kind} has no topic`);
  if (kind === 'cardTopic') {
    if (!this.topics?.length || this.topics.some((t) => !TOPIC.test(t))) this.invalidate('topics', 'cardTopic needs topic slugs');
  } else if (this.topics?.length) this.invalidate('topics', `${kind} has no topics`);
  if (kind === 'pair' && (players.length !== 2 || players[0]! >= players[1]!)) this.invalidate('players', 'a pair is two different players in sorted order');
  if (kind !== 'cardTopic' && kind !== 'pair' && !players.length) this.invalidate('players', `${kind} needs players`);
  if (kind === 'cardTopic' && players.length) this.invalidate('players', 'cardTopic has no players');
});

RestrictionSchema.index({ key: 1 }, { unique: true });
RestrictionSchema.index({ kind: 1, card: 1 });

export type RestrictionDoc = InferSchemaType<typeof RestrictionSchema> & { _id: Types.ObjectId };
