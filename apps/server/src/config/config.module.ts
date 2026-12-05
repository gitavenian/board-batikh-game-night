import { join } from 'node:path';
import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppConfigService } from './app-config.service';
import { validateEnv } from './env.schema';

/**
 * apps/server/.env, found by absolute path (this file is src/config/… or dist/config/…, both two
 * levels below apps/server), so it no longer depends on the terminal's current folder.
 */
export const SERVER_ENV_FILE = join(__dirname, '..', '..', '.env');

/** Automated tests never read the developer's .env (they get an isolated test database instead). */
const ignoreEnvFile = process.env.NODE_ENV === 'test' || !!process.env.VITEST || !!process.env.MONGODB_TEST_DB;

/**
 * forRoot() is async and validates while this file is imported; Nest awaits the promise later.
 * Marking it as handled avoids an "unhandled rejection" crash with a raw stack trace — Nest still
 * receives the same error, so start-up fails cleanly with the validation message.
 */
const configRoot = ConfigModule.forRoot({
  isGlobal: true,
  envFilePath: [SERVER_ENV_FILE],
  ignoreEnvFile,
  validate: validateEnv,
});
configRoot.catch(() => undefined);

@Global()
@Module({
  imports: [configRoot],
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
