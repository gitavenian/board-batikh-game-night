import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { HostAuthGuard } from '../auth/host-auth.guard';
import { PrecheckService } from './precheck.service';

/** Public, data-free reachability probe for /checkphone (backend step). */
@Controller('check')
export class PrecheckPublicController {
  @Get('ping')
  ping(): { ok: true; serverTime: number } {
    return { ok: true, serverTime: Date.now() };
  }
}

/**
 * /hostcheck data — laptop only (HostAuthGuard: loopback in laptop mode + host session; CSRF on writes).
 * Anonymous device labels and counts only; the phone check address comes from the approved
 * PHONE_WEB_URL (LAN / cloud) — the page falls back to its own address when unset.
 */
@Controller('check/host')
@UseGuards(HostAuthGuard)
export class PrecheckHostController {
  private readonly phoneOrigin: string | null;
  constructor(
    private readonly checks: PrecheckService,
    config: AppConfigService,
  ) {
    this.phoneOrigin = config.get('PHONE_WEB_ORIGIN');
  }

  @Get('status')
  status() {
    return { ...this.checks.status(), checkUrl: this.phoneOrigin ? `${this.phoneOrigin}/checkphone` : null, serverTime: Date.now() };
  }

  @Post('clear')
  @HttpCode(200)
  clear(): { cleared: true } {
    this.checks.clear();
    return { cleared: true };
  }
}
