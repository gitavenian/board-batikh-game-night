import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GameplayModule } from '../gameplay/gameplay.module';
import { NightModule } from '../night/night.module';
import { PhotosModule } from '../photos/photos.module';
import { SelectionModule } from '../selection/selection.module';
import { AdminBackupService } from './admin-backup.service';
import { AdminContentService } from './admin-content.service';
import { AdminGamesService } from './admin-games.service';
import { AdminHistoryService } from './admin-history.service';
import { AdminImportService } from './admin-import.service';
import { AdminPlayersService } from './admin-players.service';
import { AdminContentController, AdminGamesController, AdminHistoryController, AdminImportController, AdminNightsController, AdminOverviewController, AdminPlayersController } from './admin.controllers';

/** Laptop-only /admin dashboard API (2026-12-09). All controllers are HostAuthGuard-protected. */
@Module({
  imports: [AuthModule, NightModule, SelectionModule, PhotosModule, GameplayModule],
  controllers: [AdminOverviewController, AdminPlayersController, AdminContentController, AdminImportController, AdminGamesController, AdminNightsController, AdminHistoryController],
  providers: [AdminBackupService, AdminPlayersService, AdminContentService, AdminHistoryService, AdminGamesService, AdminImportService],
})
export class AdminModule {}
