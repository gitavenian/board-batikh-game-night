import { createHash } from 'node:crypto';
import { Schema, type InferSchemaType } from 'mongoose';

/** design.md Topic 9 — DeviceSession: which phone is which player tonight (per night only). */
export const DEVICE_SESSION_MODEL = 'DeviceSession';

/** Device tokens are stored hashed; the raw token only lives on the phone. */
export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const DeviceSessionSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true, match: /^[0-9a-f]{64}$/ },
    player: { type: Schema.Types.ObjectId, ref: 'Player', required: true },
    night: { type: Schema.Types.ObjectId, ref: 'Night', required: true },
    lastSeenAt: { type: Date, default: () => new Date() },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

/** "Take over" moves the player to the new token → one session per player per night. */
DeviceSessionSchema.index({ night: 1, player: 1 }, { unique: true });

export type DeviceSessionDoc = InferSchemaType<typeof DeviceSessionSchema>;
