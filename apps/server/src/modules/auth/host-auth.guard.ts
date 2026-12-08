import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { HostSessionService } from './host-session.service';
import { headerValue, HOST_COOKIE, isAllowedOrigin, isLoopback, parseCookies, type HttpRequestLike } from './request-security';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Protects host/admin HTTP endpoints (decided 2026-12-08):
 *  - laptop mode: only from the laptop itself (loopback address of the TCP connection — proxy
 *    headers are never trusted);
 *  - a valid host session cookie (absolute + idle expiry);
 *  - state-changing methods also need an allowed Origin AND the session's CSRF token header.
 */
@Injectable()
export class HostAuthGuard implements CanActivate {
  constructor(private readonly sessions: HostSessionService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<HttpRequestLike>();
    if (this.sessions.config.mode === 'laptop' && !isLoopback(req.socket.remoteAddress)) throw new ForbiddenException('Host access is only allowed from the laptop');
    const session = this.sessions.validate(parseCookies(headerValue(req.headers.cookie))[HOST_COOKIE]);
    if (!session) throw new UnauthorizedException('Sign in on the laptop first');
    if (!SAFE_METHODS.has(req.method)) {
      if (!isAllowedOrigin(headerValue(req.headers.origin), this.sessions.config.origins)) throw new ForbiddenException('Origin not allowed');
      if (headerValue(req.headers['x-csrf-token']) !== session.csrfToken) throw new ForbiddenException('Missing or wrong CSRF token');
    }
    req.hostSession = session;
    return true;
  }
}
