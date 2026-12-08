import { z } from 'zod';

/** Payload schemas for every accepted socket command (decided 2026-12-08). Unknown keys are refused. */
const objectId = z.string().regex(/^[0-9a-f]{24}$/);
const requestId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export const DEVICE_TOKEN = z.string().regex(/^[A-Za-z0-9_-]{32,256}$/);

export const PLAY_SCHEMAS = {
  claimPlayer: z.object({ playerId: objectId }).strict(),
  confirmTakeover: z.object({ playerId: objectId }).strict(),
  approveTakeover: z.object({ requestId }).strict(),
  rejectTakeover: z.object({ requestId }).strict(),
  leaveNight: z.object({}).strict(),
};

export const HOST_SCHEMAS = {
  hostHello: z.object({}).strict(),
  openNight: z.object({ isTest: z.boolean() }).strict(),
  approvePlayer: z.object({ requestId }).strict(),
  rejectPlayer: z.object({ requestId }).strict(),
  kick: z.object({ playerId: objectId, scope: z.enum(['game', 'tonight']) }).strict(),
  nightSettings: z.object({ isTest: z.boolean() }).strict(),
  endNight: z.object({}).strict(),
};
