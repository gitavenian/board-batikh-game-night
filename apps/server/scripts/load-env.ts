import { existsSync } from 'node:fs';

/** Loads apps/server/.env if present (Node built-in; no extra dependency). */
export function loadLocalEnv(path = '.env'): void {
  if (existsSync(path)) process.loadEnvFile(path);
}
