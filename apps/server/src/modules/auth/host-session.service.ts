import { createHash, randomBytes } from 'node:crypto';
import { verifyPassphrase } from './passphrase';
import { RateLimiter } from './rate-limiter';

/**
 * Host/admin sessions (decided 2026-12-08). In memory: a restart signs the laptop out.
 * The session token is random (256 bits), sent only as an HttpOnly cookie; only its hash is kept.
 * Each session has an absolute and an idle expiry and its own CSRF token.
 */

export interface HostAuthConfig {
  passphraseHash: string | undefined;
  ttlMs: number;
  idleMs: number;
  maxAttempts: number;
  mode: 'laptop' | 'cloud';
  origins: readonly string[];
}

export interface HostSession {
  csrfToken: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

export type LoginResult = { ok: true; token: string; csrfToken: string; expiresAt: number } | { ok: false; reason: 'disabled' | 'rateLimited' | 'invalid' };

export const hostSessionKey = (token: string) => createHash('sha256').update(token).digest('hex');
const sha = hostSessionKey;

export class HostSessionService {
  private readonly sessions = new Map<string, HostSession>();
  private readonly attempts: RateLimiter;
  /** Notified with the session key whenever a session ends (logout or expiry) — sockets are cut off. */
  private readonly revokedListeners: ((key: string) => void)[] = [];

  constructor(
    readonly config: HostAuthConfig,
    private readonly now: () => number = Date.now,
  ) {
    this.attempts = new RateLimiter(config.maxAttempts, 15 * 60 * 1000, now);
  }

  get enabled(): boolean {
    return !!this.config.passphraseHash;
  }

  /** Verifies the passphrase (rate-limited per client address) and opens a new session. */
  async login(passphrase: unknown, clientKey: string): Promise<LoginResult> {
    if (!this.enabled) return { ok: false, reason: 'disabled' };
    if (this.attempts.blocked(clientKey)) return { ok: false, reason: 'rateLimited' };
    const ok = await verifyPassphrase(passphrase, this.config.passphraseHash);
    if (!ok) {
      this.attempts.hit(clientKey);
      return { ok: false, reason: 'invalid' };
    }
    this.attempts.reset(clientKey);
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    const session: HostSession = { csrfToken: randomBytes(24).toString('base64url'), createdAt: t, lastSeenAt: t, expiresAt: t + this.config.ttlMs };
    this.sessions.set(sha(token), session);
    return { ok: true, token, csrfToken: session.csrfToken, expiresAt: session.expiresAt };
  }

  onRevoked(listener: (key: string) => void): void {
    this.revokedListeners.push(listener);
  }

  private end(key: string): void {
    if (!this.sessions.delete(key)) return;
    for (const l of this.revokedListeners) l(key);
  }

  /** Is the session (by key) still valid? Does NOT touch the idle timer (used for broadcasts). */
  isLive(key: string): boolean {
    const s = this.sessions.get(key);
    if (!s) return false;
    const t = this.now();
    if (t >= s.expiresAt || t - s.lastSeenAt >= this.config.idleMs) {
      this.end(key);
      return false;
    }
    return true;
  }

  /** Valid session for this token (a real request: touches the idle timer), or null when missing/expired. */
  validate(token: string | undefined | null): (HostSession & { key: string }) | null {
    if (!token || token.length < 32) return null;
    const key = sha(token);
    if (!this.isLive(key)) return null;
    const s = this.sessions.get(key)!;
    s.lastSeenAt = this.now();
    return { ...s, key };
  }

  logout(token: string | undefined | null): boolean {
    if (!token) return false;
    const key = sha(token);
    const existed = this.sessions.has(key);
    this.end(key);
    return existed;
  }

  /** Expires every session that is past its lifetime (called periodically). */
  sweep(): void {
    for (const key of [...this.sessions.keys()]) this.isLive(key);
  }

  /** Signs every laptop session out (e.g. after a passphrase change). */
  logoutAll(): void {
    for (const key of [...this.sessions.keys()]) this.end(key);
  }
}
