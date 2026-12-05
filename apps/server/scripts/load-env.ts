import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** apps/server/.env, found by absolute path — independent of the terminal's current folder. */
export const SERVER_ENV_FILE = join(__dirname, '..', '.env');

/** Loads apps/server/.env if present (Node built-in). Variables already set in the shell win. */
export function loadLocalEnv(path = SERVER_ENV_FILE): void {
  if (existsSync(path)) process.loadEnvFile(path);
}
