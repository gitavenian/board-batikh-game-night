import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AppConfigService } from './config/app-config.service';
import { describeMongoServer, describeTarget } from './config/database-target';
import { CorsIoAdapter } from './modules/realtime/cors-io.adapter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(AppConfigService);
  const origins = config.get('WEB_ORIGINS');

  // Credentials are allowed only for the configured origins (host cookie); every other origin is refused.
  app.enableCors({ origin: origins, credentials: true });
  app.useWebSocketAdapter(new CorsIoAdapter(app, origins));
  app.enableShutdownHooks();

  const host = config.get('SERVER_HOST');
  const port = config.get('SERVER_PORT');
  await app.listen(port, host);

  const logger = new Logger('Bootstrap');
  logger.log(`Board Batikh server on http://${host}:${port} (mode=${config.get('NIGHT_MODE')})`);
  // Server address without credentials or query options; the data set is shown explicitly.
  logger.log(
    `MongoDB: ${describeMongoServer(config.get('MONGODB_URI'))} · DATA: ${describeTarget({ kind: config.get('DATABASE_KIND'), dbName: config.get('MONGODB_DB') })}`,
  );
}

bootstrap().catch((error: unknown) => {
  // e.g. the index guard refused to start. Details were already logged; exit with a failure code.
  new Logger('Bootstrap').error(`Server did not start: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  process.exit(1);
});
