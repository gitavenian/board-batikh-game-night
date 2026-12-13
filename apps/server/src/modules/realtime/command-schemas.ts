import { DISCONNECT_CHOICES, END_GAME_MODES, GAME_KEYS, TONES } from '@board-batikh/shared';
import { z } from 'zod';

/** Payload schemas for every accepted socket command (decided 2026-12-08). Unknown keys are refused. */
const objectId = z.string().regex(/^[0-9a-f]{24}$/);
const requestId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);
/** The phase a phone was looking at (stale commands are refused by the engine). */
const phaseId = z.string().min(1).max(200).optional();

export const DEVICE_TOKEN = z.string().regex(/^[A-Za-z0-9_-]{32,256}$/);

export const PLAY_SCHEMAS = {
  claimPlayer: z.object({ playerId: objectId }).strict(),
  confirmTakeover: z.object({ playerId: objectId }).strict(),
  approveTakeover: z.object({ requestId }).strict(),
  rejectTakeover: z.object({ requestId }).strict(),
  leaveNight: z.object({}).strict(),
  searchHidden: z.object({ name: z.string().trim().min(2).max(40) }).strict(),
  newPlayer: z
    .object({
      en: z.string().trim().min(1).max(60),
      ar: z.string().max(60).optional(),
      hy: z.string().max(60).optional(),
      pronoun: z.enum(['he', 'she']),
    })
    .strict(),
  cancelClaim: z.object({ requestId }).strict(),
  /** ⚙️ Rename (lobby / menu only): same limits as the Player record (English required, ≤ 60). */
  rename: z
    .object({
      en: z.string().trim().min(1).max(60),
      ar: z.string().max(60).optional(),
      hy: z.string().max(60).optional(),
    })
    .strict(),
};

/**
 * Gameplay + lobby commands from phones (2026-12-08). Game-specific payloads (`payload`, `action`,
 * setting values) stay `unknown` here: the engine / game module validates them; the socket adapter
 * already caps every message at 64 KB.
 */
export const GAMEPLAY_SCHEMAS = {
  /** Next/Begin act immediately (no 3…2…1): the phase id is REQUIRED so a double tap never skips a phase. */
  begin: z.object({ phaseId: z.string().min(1).max(200) }).strict(),
  resume: z.object({}).strict(),
  disconnectChoice: z.object({ choice: z.enum(DISCONNECT_CHOICES) }).strict(),
  addTime: z.object({ phaseId }).strict(),
  draft: z.object({ payload: z.unknown(), phaseId }).strict(),
  submit: z.object({ payload: z.unknown(), phaseId }).strict(),
  edit: z.object({ phaseId }).strict(),
  next: z.object({ phaseId: z.string().min(1).max(200) }).strict(),
  backToMenu: z.object({}).strict(),
  gameAction: z.object({ action: z.unknown(), phaseId }).strict(),
  pauseGame: z.object({}).strict(),
  manageSkip: z.object({ phaseId: z.string().min(1).max(200) }).strict(),
  manageEnd: z.object({ mode: z.enum(END_GAME_MODES), phaseId: z.string().min(1).max(200) }).strict(),
  manageTimer: z.object({ key: z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,39}$/), value: z.union([z.number().int().min(0).max(3600), z.literal('noLimit')]) }).strict(),
  manageAddTime: z.object({ requestId, phaseId: z.string().min(1).max(200) }).strict(),
  pickGame: z.object({ game: z.enum(GAME_KEYS) }).strict(),
  changeSetting: z.object({ key: z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,39}$/), value: z.unknown() }).strict(),
  takeOverSetup: z.object({}).strict(),
  backFromSetup: z.object({}).strict(),
  start: z.object({}).strict(),
  startNow: z.object({}).strict(),
  openMenu: z.object({}).strict(),
  showScoreboard: z.object({ tab: z.enum(['tonight', 'allTime']).default('tonight') }).strict(),
  hideScoreboard: z.object({}).strict(),
};

/** Pack choice as a setting value (`changeSetting { key: 'packs' }`). */
export const PACKS_SETTING = z.array(z.object({ pack: objectId, tones: z.array(z.enum(TONES)).min(1).max(4).optional() }).strict()).min(1).max(40);

export const HOST_SCHEMAS = {
  hostHello: z.object({}).strict(),
  openNight: z.object({ isTest: z.boolean() }).strict(),
  approvePlayer: z.object({ requestId }).strict(),
  rejectPlayer: z.object({ requestId }).strict(),
  kick: z.object({ playerId: objectId, scope: z.enum(['game', 'tonight']) }).strict(),
  nightSettings: z.object({ isTest: z.boolean().optional(), allowEdits: z.boolean().optional() }).strict().refine((v) => v.isTest !== undefined || v.allowEdits !== undefined),
  endNight: z.object({}).strict(),
  dismissSummary: z.object({}).strict(),
  /** P2-5: the laptop host dismisses the crash-recovery notice. */
  dismissRecoveryNotice: z.object({}).strict(),
  summaryNext: z.object({ at: z.number().int().min(0).max(1000) }).strict(),
  cancelNight: z.object({}).strict(),
  connectionCheck: z.object({}).strict(),
  /** ⚙️ Pause (opening the ⚙️ overlay sends reason "settingsOpen"). */
  pause: z.object({ reason: z.enum(['host', 'settingsOpen']).default('host') }).strict(),
  skipRound: z.object({}).strict(),
  editScore: z.object({ scoreKey: z.string().min(1).max(64), delta: z.number().int().min(-1000).max(1000) }).strict(),
  endGame: z.object({ mode: z.enum(END_GAME_MODES) }).strict(),
  setTimer: z.object({ key: z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,39}$/), value: z.union([z.number().int().min(0).max(3600), z.literal('noLimit')]) }).strict(),
  hostAddTime: z.object({ requestId, phaseId: z.string().min(1).max(200) }).strict(),
};
