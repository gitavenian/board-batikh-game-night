import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { ModelsModule } from './database/models.module';
import { HealthController } from './health/health.controller';
import { ContentModule } from './modules/content/content.module';
import { AuthModule } from './modules/auth/auth.module';
import { NightModule } from './modules/night/night.module';
import { PhotosModule } from './modules/photos/photos.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { SelectionModule } from './modules/selection/selection.module';
import { GameplayModule } from './modules/gameplay/gameplay.module';
import { AdminModule } from './modules/admin/admin.module';
import { PrecheckModule } from './modules/precheck/precheck.module';
import { LanModule } from './modules/lan/lan.module';

@Module({
  imports: [AppConfigModule, PhotosModule, DatabaseModule, ModelsModule, ContentModule, AuthModule, NightModule, SelectionModule, GameplayModule, RealtimeModule, AdminModule, PrecheckModule, LanModule],
  controllers: [HealthController],
})
export class AppModule {}
