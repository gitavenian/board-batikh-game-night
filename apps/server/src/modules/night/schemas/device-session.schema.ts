import { createHash } from 'node:crypto';
import { Schema, type InferSchemaType, type Model } from 'mongoose';

/** design.md Topic 9 — DeviceSession: which phone is which player tonight (per night only). */
export const DEVICE_SESSION_MODEL = 'DeviceSession';

/** Device tokens are stored hashed; the raw token only lives on the phone. */
export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const DeviceSessionSchema = new Schema(
  {
    /**
     * SHA-256 of the phone's token. Never returned by normal queries (select: false) and never
     * serialized (toJSON/toObject) — look sessions up BY the hash, never send it anywhere.
     */
    tokenHash: { type: String, required: true, unique: true, match: /^[0-9a-f]{64}$/, select: false },
    player: { type: Schema.Types.ObjectId, ref: 'Player', required: true },
    night: { type: Schema.Types.ObjectId, ref: 'Night', required: true },
    lastSeenAt: { type: Date, default: () => new Date() },
    /**
     * Voluntary leave (decided 2026-12-08, 2-A): the original device keeps a RETURN-ONLY credential —
     * it can only be used to come back; no gameplay actions or private information while departed.
     */
    returnOnly: { type: Boolean, default: false },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: { transform: (_doc, ret) => ({ ...ret, tokenHash: undefined }) },
    toObject: { transform: (_doc, ret) => ({ ...ret, tokenHash: undefined }) },
  },
);

/**
 * Reference checks on every real write: the night exists and is OPEN (device memory is per night
 * only), the player exists and has joined that night (design.md Topic 3/9).
 */
DeviceSessionSchema.pre('validate', async function () {
  const db = (this.constructor as Model<unknown>).db;
  if (db.readyState !== 1) return;
  const night = await db.collection('nights').findOne({ _id: this.night }, { projection: { status: 1, players: 1, departed: 1, ending: 1 } });
  if (!night) this.invalidate('night', 'Night does not exist');
  else if (night.status !== 'open') this.invalidate('night', 'Device sessions only belong to the open night');
  else if (night.ending) this.invalidate('night', 'The night is ending');
  else if (!(night.players as unknown[]).map(String).includes(String(this.player))) this.invalidate('player', 'The player has not joined this night');
  else if (((night.departed as unknown[] | undefined) ?? []).map(String).includes(String(this.player))) this.invalidate('player', 'The player is no longer active tonight');
  if (!(await db.collection('players').countDocuments({ _id: this.player }, { limit: 1 }))) this.invalidate('player', 'Player does not exist');
});

/** "Take over" moves the player to the new token → one session per player per night. */
DeviceSessionSchema.index({ night: 1, player: 1 }, { unique: true });

export type DeviceSessionDoc = InferSchemaType<typeof DeviceSessionSchema>;
