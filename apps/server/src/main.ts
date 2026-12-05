import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { AppConfigService } from './config/app-config.service';
import { redactMongoUri } from './config/env.schema';
import { CorsIoAdapter } from './modules/realtime/cors-io.adapter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(AppConfigService);
  const origins = config.get('WEB_ORIGINS');

  app.enableCors({ origin: origins });
  app.useWebSocketAdapter(new CorsIoAdapter(app, origins));
  app.enableShutdownHooks();

  const host = config.get('SERVER_HOST');
  const port = config.get('SERVER_PORT');
  await app.listen(port, host);

  const logger = new Logger('Bootstrap');
  logger.log(`Board Batikh server on http://${host}:${port} (mode=${config.get('NIGHT_MODE')})`);
  logger.log(`MongoDB: ${redactMongoUri(config.get('MONGODB_URI'))}`);
}

void bootstrap();
