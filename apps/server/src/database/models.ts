import type { Connection, Schema } from 'mongoose';
import { CARD_MODEL, CardSchema } from '../modules/content/schemas/card.schema';
import { GAME_MODEL, GameSchema } from '../modules/content/schemas/game.schema';
import { PACK_MODEL, PackSchema } from '../modules/content/schemas/pack.schema';
import { ASKED_MODEL, AskedSchema, SEEN_MODEL, SeenSchema } from '../modules/content/schemas/seen-asked.schema';
import { DEVICE_SESSION_MODEL, DeviceSessionSchema } from '../modules/night/schemas/device-session.schema';
import { LIVE_STATE_MODEL, LiveStateSchema } from '../modules/night/schemas/live-state.schema';
import { NIGHT_MODEL, NightSchema } from '../modules/night/schemas/night.schema';
import { PHOTO_MODEL, PhotoSchema } from '../modules/photos/schemas/photo.schema';
import { PLAYER_MODEL, PlayerSchema } from '../modules/players/schemas/player.schema';
import { SETTINGS_MODEL, SettingsSchema } from '../modules/settings/schemas/settings.schema';
import { RESTRICTION_MODEL, RestrictionSchema } from '../modules/selection/schemas/restriction.schema';
import {
  CARD_NAME_HISTORY_MODEL,
  CARD_SHOWN_MODEL,
  CardNameHistorySchema,
  CardShownSchema,
  PLAYTHROUGH_MODEL,
  PlaythroughSchema,
} from '../modules/selection/schemas/history.schema';

/** Every documented model (design.md Topics 9–10 + Dataset). */
export const MODEL_DEFINITIONS: ReadonlyArray<{ name: string; schema: Schema }> = [
  { name: PLAYER_MODEL, schema: PlayerSchema },
  { name: GAME_MODEL, schema: GameSchema },
  { name: NIGHT_MODEL, schema: NightSchema },
  { name: LIVE_STATE_MODEL, schema: LiveStateSchema },
  { name: DEVICE_SESSION_MODEL, schema: DeviceSessionSchema },
  { name: SEEN_MODEL, schema: SeenSchema },
  { name: ASKED_MODEL, schema: AskedSchema },
  { name: PHOTO_MODEL, schema: PhotoSchema },
  { name: PACK_MODEL, schema: PackSchema },
  { name: CARD_MODEL, schema: CardSchema },
  { name: SETTINGS_MODEL, schema: SettingsSchema },
  // Shared content selection (2026-12-08) — server-only.
  { name: RESTRICTION_MODEL, schema: RestrictionSchema },
  { name: PLAYTHROUGH_MODEL, schema: PlaythroughSchema },
  { name: CARD_SHOWN_MODEL, schema: CardShownSchema },
  { name: CARD_NAME_HISTORY_MODEL, schema: CardNameHistorySchema },
];

/** Registers all models on a raw connection (scripts and tests outside Nest). */
export function registerModels(connection: Connection): Connection {
  for (const { name, schema } of MODEL_DEFINITIONS) {
    if (!connection.models[name]) connection.model(name, schema);
  }
  return connection;
}
