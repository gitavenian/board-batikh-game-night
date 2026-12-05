import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { ModelsModule } from './database/models.module';
import { HealthController } from './health/health.controller';
import { ContentModule } from './modules/content/content.module';
import { RealtimeModule } from './modules/realtime/realtime.module';

@Module({
  imports: [AppConfigModule, DatabaseModule, ModelsModule, ContentModule, RealtimeModule],
  controllers: [HealthController],
})
export class AppModule {}
