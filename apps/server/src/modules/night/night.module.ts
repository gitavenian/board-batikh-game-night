import { Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { HistoryService } from './history.service';
import { DenyAllHostAuthorizer, HOST_AUTHORIZER } from './host-authorizer';
import { NightService } from './night.service';
import { SessionService } from './session.service';
import { TrackingService } from './tracking.service';

/** Runs startup recovery once the app (and database) is up — before any gameplay is accepted. */
@Injectable()
export class NightRecovery implements OnApplicationBootstrap {
  private readonly logger = new Logger('NightRecovery');
  constructor(private readonly night: NightService) {}

  async onApplicationBootstrap(): Promise<void> {
    const r = await this.night.recoverOnStartup();
    const did = [
      r.endingsFinished.length ? `finished ${r.endingsFinished.length} interrupted ending(s)` : '',
      r.orphanLiveStateRemoved ? 'removed a live state with no unfinished night' : '',
      r.orphanSessionsRemoved ? `removed ${r.orphanSessionsRemoved} stale session(s)` : '',
    ].filter(Boolean);
    this.logger.log(`Night recovery: ${did.length ? did.join(', ') : 'nothing to recover'}${r.unfinishedNight ? ' · an unfinished night is open' : ''}${r.liveStateToResume ? ' · a game will resume paused' : ''}`);
  }
}

/** Internal Night/session services. No controllers or socket handlers are registered (auth blocker). */
@Module({
  // Host approvals are DENIED until host authentication exists (no temporary bypass).
  providers: [NightService, SessionService, TrackingService, HistoryService, NightRecovery, { provide: HOST_AUTHORIZER, useClass: DenyAllHostAuthorizer }],
  exports: [NightService, SessionService, TrackingService, HistoryService],
})
export class NightModule {}
