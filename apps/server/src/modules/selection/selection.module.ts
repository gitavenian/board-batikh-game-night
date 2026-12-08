import { Module } from '@nestjs/common';
import { NightModule } from '../night/night.module';
import { ContentHistoryService } from './content-history.service';
import { ContentSnapshotService } from './content-snapshot.service';
import { RestrictionService } from './restriction.service';
import { SeenAdminService } from './seen-admin.service';

/**
 * Shared content selection + personalization (approved 2026-12-08). Internal services only:
 * no controllers or socket handlers (admin HTTP surfaces wait for the /admin frontend work).
 */
@Module({
  imports: [NightModule],
  providers: [RestrictionService, ContentHistoryService, ContentSnapshotService, SeenAdminService],
  exports: [RestrictionService, ContentHistoryService, ContentSnapshotService, SeenAdminService],
})
export class SelectionModule {}
