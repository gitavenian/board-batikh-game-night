import { describe, expect, it } from 'vitest';
import { validateEnv } from '../src/config/env.schema';
import { ApprovalService } from '../src/modules/auth/approval.service';
import { HostAuthController } from '../src/modules/auth/host-auth.controller';
import { HostAuthGuard } from '../src/modules/auth/host-auth.guard';
import { hostSessionKey, HostSessionService } from '../src/modules/auth/host-session.service';
import { authorizeHostHandshake } from '../src/modules/realtime/host.gateway';
import { hashPassphrase, verifyPassphrase } from '../src/modules/auth/passphrase';
import { RateLimiter } from '../src/modules/auth/rate-limiter';
import { isAllowedOrigin, isLoopback, parseCookies } from '../src/modules/auth/request-security';

/** Authentication building blocks — no database, synthetic passphrases only. */
const PASS = 'synthetic-test-passphrase-123';

describe('passphrase hashing', () => {
  it('scrypt hash verifies only the right passphrase; the hash never contains it', async () => {
    const hash = await hashPassphrase(PASS);
    expect(hash).toMatch(/^scrypt\$\d+\$\d+\$\d+\$/);
    expect(hash).not.toContain(PASS);
    expect(await verifyPassphrase(PASS, hash)).toBe(true);
    expect(await verifyPassphrase('synthetic-test-passphrase-124', hash)).toBe(false);
    expect(await verifyPassphrase(undefined, hash)).toBe(false);
    expect(await verifyPassphrase(PASS, undefined)).toBe(false);
    expect(await verifyPassphrase(PASS, 'scrypt$garbage')).toBe(false);
    expect(await hashPassphrase(PASS)).not.toBe(hash); // salted
    await expect(hashPassphrase('short')).rejects.toThrow(/12 characters/);
    expect(validateEnv({ HOST_PASSPHRASE_HASH: hash }).HOST_PASSPHRASE_HASH).toBe(hash);
    expect(() => validateEnv({ HOST_PASSPHRASE_HASH: PASS })).toThrow(/HOST_PASSPHRASE_HASH/); // a raw passphrase is refused
  });
});

describe('host sessions', () => {
  const config = async (over = {}) => ({ passphraseHash: await hashPassphrase(PASS), ttlMs: 60_000, idleMs: 20_000, maxAttempts: 3, mode: 'laptop' as const, origins: ['http://localhost:3000'], ...over });

  it('login, absolute + idle expiry, logout; sign-in disabled without a configured hash', async () => {
    let t = 0;
    const s = new HostSessionService(await config(), () => t);
    const ok = await s.login(PASS, 'k');
    expect(ok.ok).toBe(true);
    const token = (ok as { token: string }).token;
    expect(s.validate(token)).toBeTruthy();
    t = 15_000;
    expect(s.validate(token)).toBeTruthy(); // touched
    t = 34_000; // 19 s idle
    expect(s.validate(token)).toBeTruthy();
    t = 55_000; // 21 s idle
    expect(s.validate(token)).toBeNull();
    const again = (await s.login(PASS, 'k')) as { token: string };
    for (t = 55_000; t < 115_000; t += 10_000) s.validate(again.token); // keep it active
    expect(s.validate(again.token)).toBeNull(); // absolute lifetime
    const third = (await s.login(PASS, 'k')) as { token: string };
    expect(s.logout(third.token)).toBe(true);
    expect(s.validate(third.token)).toBeNull();
    expect(s.validate('forged-forged-forged-forged-forged-forged')).toBeNull();
    expect(await new HostSessionService(await config({ passphraseHash: undefined })).login(PASS, 'k')).toEqual({ ok: false, reason: 'disabled' });
  });

  it('failed sign-ins are rate-limited per client; the right passphrase is refused while limited', async () => {
    let t = 0;
    const s = new HostSessionService(await config(), () => t);
    for (let i = 0; i < 3; i += 1) expect(await s.login('wrong-passphrase-0000', 'attacker')).toEqual({ ok: false, reason: 'invalid' });
    expect(await s.login(PASS, 'attacker')).toEqual({ ok: false, reason: 'rateLimited' });
    expect((await s.login(PASS, 'someone-else')).ok).toBe(true);
    t = 16 * 60_000;
    expect((await s.login(PASS, 'attacker')).ok).toBe(true);
  });
});

describe('request checks', () => {
  it('loopback detection never trusts names or forwarded headers, only the socket address', () => {
    for (const a of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) expect(isLoopback(a)).toBe(true);
    for (const a of ['192.168.1.15', '10.0.0.2', '::ffff:192.168.1.15', 'localhost', '', undefined]) expect(isLoopback(a)).toBe(false);
  });
  it('origins must match exactly; a missing origin is refused', () => {
    const allowed = ['http://localhost:3000'];
    expect(isAllowedOrigin('http://localhost:3000', allowed)).toBe(true);
    for (const o of ['http://localhost:3001', 'http://evil.example', 'http://localhost:3000.evil.example', 'null', '', undefined]) expect(isAllowedOrigin(o, allowed)).toBe(false);
  });
  it('cookie parsing', () => {
    expect(parseCookies('a=1; bb_host=x%3Dy; broken')).toEqual({ a: '1', bb_host: 'x=y' });
  });
  it('rate limiter windows', () => {
    let t = 0;
    const r = new RateLimiter(2, 1000, () => t);
    expect([r.hit('s'), r.hit('s'), r.hit('s')]).toEqual([true, true, false]);
    t = 1000;
    expect(r.hit('s')).toBe(true);
  });
});

describe('approvals', () => {
  const action = { type: 'claimProfile' as const, nightId: 'n1', playerId: 'p1', deviceTokenHash: 'h1' };
  it('single-use, bound to action/night/player/device, expiring; no double approval', async () => {
    let t = 0;
    const a = new ApprovalService(10_000, () => t);
    const r = a.createRequest({ action: 'claimProfile', nightId: 'n1', playerId: 'p1', deviceTokenHash: 'h1' });
    expect(a.createRequest({ action: 'claimProfile', nightId: 'n1', playerId: 'p1', deviceTokenHash: 'h1' }).id).toBe(r.id); // same pending request
    const proof = a.approve(r.id)!;
    expect(a.approve(r.id)).toBeNull(); // concurrent / repeated approval
    expect(await a.verify(proof, { ...action, deviceTokenHash: 'other-device' })).toBe(false); // consumed even on mismatch
    expect(await a.verify(proof, action)).toBe(false); // replay after consumption

    const r2 = a.createRequest({ action: 'claimProfile', nightId: 'n1', playerId: 'p1', deviceTokenHash: 'h1' });
    const p2 = a.approve(r2.id)!;
    expect(await a.verify(p2, action)).toBe(true);
    expect(await a.verify(p2, action)).toBe(false); // single use

    const r3 = a.createRequest({ action: 'takeover', nightId: 'n1', playerId: 'p1', deviceTokenHash: 'h1' });
    const p3 = a.approve(r3.id)!;
    expect(await a.verify(p3, action)).toBe(false); // wrong action
    const r4 = a.createRequest({ action: 'claimProfile', nightId: 'n1', playerId: 'p1', deviceTokenHash: 'h1' });
    const p4 = a.approve(r4.id)!;
    t = 11_000;
    expect(await a.verify(p4, action)).toBe(false); // expired
    expect(a.approve(a.createRequest({ ...action, action: 'claimProfile' }).id, { playerId: 'someone-else' })).toBeNull(); // guarded approve
    expect(await a.verify({ proof: 'x'.repeat(40) }, action)).toBe(false); // forged
  });

  it('SYS-03: one actionable request per player — same device reuses it; a newer device supersedes; obsolete ones removed; expiry; reject idempotent', async () => {
    let t = 0;
    const a = new ApprovalService(10_000, () => t);
    const base = { action: 'takeover' as const, nightId: 'n1', playerId: 'p1' };
    const first = a.open({ ...base, deviceTokenHash: 'h1' });
    expect(first.superseded).toEqual([]);
    const repeat = a.open({ ...base, deviceTokenHash: 'h1' });
    expect(repeat.request.id).toBe(first.request.id);
    expect(a.pending('n1')).toHaveLength(1);
    // another player's request is independent
    a.open({ ...base, playerId: 'p2', deviceTokenHash: 'h9' });
    // a second device for the same player: the older pending request is superseded (removed, returned)
    const second = a.open({ ...base, deviceTokenHash: 'h2' });
    expect(second.superseded.map((r) => r.id)).toEqual([first.request.id]);
    expect(a.pending('n1').filter((r) => r.playerId === 'p1').map((r) => r.id)).toEqual([second.request.id]);
    expect(a.approve(first.request.id)).toBeNull(); // the superseded request can't be approved
    // same device, different action for the same player → replaces its own older request too
    const third = a.open({ ...base, action: 'claimProfile', deviceTokenHash: 'h2' });
    expect(third.superseded.map((r) => r.id)).toEqual([second.request.id]);
    // removeWhere only touches PENDING requests
    const proof = a.approve(third.request.id)!;
    expect(a.removeWhere((r) => r.playerId === 'p1')).toEqual([]);
    expect(await a.verify(proof, { type: 'claimProfile', nightId: 'n1', playerId: 'p1', deviceTokenHash: 'h2' })).toBe(true);
    // reject: once; a repeat (or an unknown id) returns false and changes nothing
    const r = a.open({ ...base, deviceTokenHash: 'h3' }).request;
    expect(a.reject(r.id)).toBe(true);
    expect(a.reject(r.id)).toBe(false);
    expect(a.reject('unknown-request')).toBe(false);
    expect(a.approve(r.id)).toBeNull();
    // expiry: gone from the pending list, can't be approved
    const late = a.open({ ...base, playerId: 'p3', deviceTokenHash: 'h4' }).request;
    t = 10_001;
    expect(a.pending('n1').map((x) => x.id)).not.toContain(late.id);
    expect(a.approve(late.id)).toBeNull();
    expect(a.get(late.id)).toBeNull();
  });
});

describe('laptop-only access and fail-closed configuration (no network needed)', () => {
  const ctx = (req: Record<string, unknown>) => ({ switchToHttp: () => ({ getRequest: () => req }) }) as never;
  const make = async (over: Partial<ConstructorParameters<typeof HostSessionService>[0]> = {}) =>
    new HostSessionService({ passphraseHash: await hashPassphrase(PASS), ttlMs: 60_000, idleMs: 60_000, maxAttempts: 5, mode: 'laptop', origins: ['http://localhost:3000'], ...over });

  it('HTTP guard + socket handshake refuse non-loopback addresses in laptop mode, even with a valid session', async () => {
    const s = await make();
    const { token } = (await s.login(PASS, 'k')) as { token: string };
    const cookie = `bb_host=${token}`;
    const guard = new HostAuthGuard(s);
    expect(guard.canActivate(ctx({ method: 'GET', headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } }))).toBe(true);
    expect(() => guard.canActivate(ctx({ method: 'GET', headers: { cookie }, socket: { remoteAddress: '192.168.1.15' } }))).toThrow(/only allowed from the laptop/);
    expect(() => guard.canActivate(ctx({ method: 'GET', headers: { cookie, 'x-forwarded-for': '127.0.0.1' }, socket: { remoteAddress: '10.0.0.5' } }))).toThrow(/laptop/); // proxy headers ignored
    expect(authorizeHostHandshake({ address: '127.0.0.1', headers: { cookie } }, s)).toBe(token);
    expect(authorizeHostHandshake({ address: '::ffff:192.168.1.15', headers: { cookie } }, s)).toBeNull();
    expect(authorizeHostHandshake({ address: '127.0.0.1', headers: {} }, s)).toBeNull();
    // Cloud mode: any address, but still the passphrase session.
    const cloud = await make({ mode: 'cloud' });
    const c = (await cloud.login(PASS, 'k')) as { token: string };
    expect(authorizeHostHandshake({ address: '203.0.113.7', headers: { cookie: `bb_host=${c.token}` } }, cloud)).toBe(c.token);
    expect(authorizeHostHandshake({ address: '203.0.113.7', headers: {} }, cloud)).toBeNull();
  });

  it('state-changing requests need the right Origin and CSRF token', async () => {
    const s = await make();
    const r = (await s.login(PASS, 'k')) as { token: string; csrfToken: string };
    const guard = new HostAuthGuard(s);
    const base = { method: 'POST', socket: { remoteAddress: '127.0.0.1' } };
    expect(() => guard.canActivate(ctx({ ...base, headers: { cookie: `bb_host=${r.token}`, origin: 'http://localhost:3000' } }))).toThrow(/CSRF/);
    expect(() => guard.canActivate(ctx({ ...base, headers: { cookie: `bb_host=${r.token}`, 'x-csrf-token': r.csrfToken } }))).toThrow(/Origin/);
    expect(guard.canActivate(ctx({ ...base, headers: { cookie: `bb_host=${r.token}`, origin: 'http://localhost:3000', 'x-csrf-token': r.csrfToken } }))).toBe(true);
  });

  it('missing passphrase configuration fails closed: no login, no host socket, no admin', async () => {
    const s = await make({ passphraseHash: undefined });
    expect(s.enabled).toBe(false);
    expect(await s.login(PASS, 'k')).toEqual({ ok: false, reason: 'disabled' });
    expect(authorizeHostHandshake({ address: '127.0.0.1', headers: { cookie: 'bb_host=' + 'x'.repeat(43) } }, s)).toBeNull();
    const ctl = new HostAuthController(s);
    await expect(ctl.login({ method: 'POST', headers: { origin: 'http://localhost:3000' }, socket: { remoteAddress: '127.0.0.1' } }, { setHeader: () => undefined }, { passphrase: PASS })).rejects.toThrow(/not configured/);
    expect(() => new HostAuthGuard(s).canActivate(ctx({ method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } }))).toThrow(/Sign in/);
  });

  it('logout and expiry notify listeners (sockets are cut off); isLive never extends the idle timer', async () => {
    let t = 0;
    const s = new HostSessionService({ passphraseHash: await hashPassphrase(PASS), ttlMs: 100_000, idleMs: 10_000, maxAttempts: 5, mode: 'laptop', origins: [] }, () => t);
    const revoked: string[] = [];
    s.onRevoked((k) => revoked.push(k));
    const a = (await s.login(PASS, 'k')) as { token: string };
    const b = (await s.login(PASS, 'k')) as { token: string };
    s.logout(a.token);
    expect(revoked).toHaveLength(1);
    t = 9_000;
    expect(s.isLive(revoked[0]!)).toBe(false);
    const keyB = hostSessionKey(b.token);
    expect(s.isLive(keyB)).toBe(true);
    t = 11_000; // idle passed; isLive at 9 s must not have refreshed it
    s.sweep();
    expect(revoked).toEqual([hostSessionKey(a.token), keyB]);
  });
});
