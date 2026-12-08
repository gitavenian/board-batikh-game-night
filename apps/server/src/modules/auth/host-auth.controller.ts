import { Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Post, Req, Res, ServiceUnavailableException, UnauthorizedException, UseGuards } from '@nestjs/common';
import { HostAuthGuard } from './host-auth.guard';
import { HostSessionService } from './host-session.service';
import { headerValue, HOST_COOKIE, isAllowedOrigin, isLoopback, parseCookies, type HttpRequestLike, type HttpResponseLike } from './request-security';

/**
 * Host/admin sign-in (decided 2026-12-08). Only these routes exist; nothing else is exposed.
 * The passphrase is never logged or echoed. Cookie: HttpOnly, SameSite=Strict, Path=/,
 * Secure in cloud mode, Max-Age = session lifetime.
 */
@Controller('auth/host')
export class HostAuthController {
  constructor(private readonly sessions: HostSessionService) {}

  private cookie(value: string, maxAgeSeconds: number): string {
    const parts = [`${HOST_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
    if (this.sessions.config.mode === 'cloud') parts.push('Secure');
    return parts.join('; ');
  }

  @Post('login')
  @HttpCode(200)
  async login(@Req() req: HttpRequestLike, @Res({ passthrough: true }) res: HttpResponseLike, @Body() body: unknown): Promise<{ csrfToken: string; expiresAt: number }> {
    if (this.sessions.config.mode === 'laptop' && !isLoopback(req.socket.remoteAddress)) throw new ForbiddenException('Host sign-in is only allowed on the laptop');
    if (!isAllowedOrigin(headerValue(req.headers.origin), this.sessions.config.origins)) throw new ForbiddenException('Origin not allowed');
    const passphrase = (body as { passphrase?: unknown } | undefined)?.passphrase;
    const result = await this.sessions.login(passphrase, req.socket.remoteAddress ?? 'unknown');
    if (!result.ok) {
      if (result.reason === 'disabled') throw new ServiceUnavailableException('Host sign-in is not configured');
      if (result.reason === 'rateLimited') throw new HttpException('Too many attempts — wait a few minutes', HttpStatus.TOO_MANY_REQUESTS);
      throw new UnauthorizedException('Wrong passphrase');
    }
    res.setHeader('Set-Cookie', this.cookie(result.token, Math.floor(this.sessions.config.ttlMs / 1000)));
    return { csrfToken: result.csrfToken, expiresAt: result.expiresAt };
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(HostAuthGuard)
  logout(@Req() req: HttpRequestLike, @Res({ passthrough: true }) res: HttpResponseLike): { ok: true } {
    this.sessions.logout(parseCookies(headerValue(req.headers.cookie))[HOST_COOKIE]);
    res.setHeader('Set-Cookie', this.cookie('', 0));
    return { ok: true };
  }

  /** Is this laptop signed in? Returns the CSRF token for later state-changing requests. */
  @Get('session')
  session(@Req() req: HttpRequestLike): { authenticated: boolean; csrfToken?: string; expiresAt?: number } {
    if (this.sessions.config.mode === 'laptop' && !isLoopback(req.socket.remoteAddress)) return { authenticated: false };
    const s = this.sessions.validate(parseCookies(headerValue(req.headers.cookie))[HOST_COOKIE]);
    return s ? { authenticated: true, csrfToken: s.csrfToken, expiresAt: s.expiresAt } : { authenticated: false };
  }
}

/** /admin HTTP API (content editor — later). Same authenticated laptop session; never a player token. */
@Controller('admin')
@UseGuards(HostAuthGuard)
export class AdminController {
  @Get('status')
  status(): { ok: true; role: 'admin' } {
    return { ok: true, role: 'admin' };
  }
}
