import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { ApprovalService } from './approval.service';
import { AdminController, HostAuthController } from './host-auth.controller';
import { HostAuthGuard } from './host-auth.guard';
import { HostSessionService } from './host-session.service';

/** Host/admin authentication + approvals (decided 2026-12-08). */
@Module({
  controllers: [HostAuthController, AdminController],
  providers: [
    {
      provide: HostSessionService,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) =>
        new HostSessionService({
          passphraseHash: config.get('HOST_PASSPHRASE_HASH'),
          ttlMs: config.get('HOST_SESSION_TTL_MINUTES') * 60_000,
          idleMs: config.get('HOST_SESSION_IDLE_MINUTES') * 60_000,
          maxAttempts: config.get('HOST_LOGIN_MAX_ATTEMPTS'),
          mode: config.get('NIGHT_MODE'),
          origins: config.get('WEB_ORIGINS'),
        }),
    },
    { provide: ApprovalService, inject: [AppConfigService], useFactory: (config: AppConfigService) => new ApprovalService(config.get('APPROVAL_TTL_SECONDS') * 1000) },
    HostAuthGuard,
  ],
  exports: [HostSessionService, ApprovalService, HostAuthGuard],
})
export class AuthModule {}
