import { z } from 'zod';
import { resolvePhotoLimits } from '../modules/photos/photo-limits';
import { DATA_SETS, resolveDatabaseTarget, type DatabaseKind } from './database-target';

/** Validated server environment. Defaults are safe for local development (localhost, synthetic data). */
const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SERVER_HOST: z.string().min(1).default('127.0.0.1'),
  SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  /** MongoDB server address (local or Atlas). The database itself is chosen by DATA_SET. */
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//, 'MONGODB_URI must start with mongodb:// or mongodb+srv://')
    .default('mongodb://127.0.0.1:27017'),
  /** Whose data: synthetic → board_batikh_dev (default), real → board_batikh. */
  DATA_SET: z.enum(DATA_SETS).default('synthetic'),
  /** Set only by the automated-test helper: an allocated board_batikh_test_* database. */
  MONGODB_TEST_DB: z.string().optional(),
  /** Set by Vitest while tests run (used to force test databases). */
  VITEST: z.string().optional(),
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  NIGHT_MODE: z.enum(['laptop', 'cloud']).default('laptop'),
  /**
   * LAN testing (2026-12-08): the address phones open, e.g. http://192.168.1.20:3000 — used for the
   * lobby QR code and "or open" text. Unset → the laptop page's own address (localhost).
   * Must be one of WEB_ORIGINS and, in laptop mode, a private Wi-Fi address (never public).
   */
  PHONE_WEB_URL: z.string().trim().optional(),
  /**
   * Milestone 3 testing (2026-12-09): '1' registers the SYNTHETIC shared-controls test game. Allowed
   * ONLY with the synthetic data set outside production — refused at startup otherwise.
   */
  BB_SYNTHETIC_GAMES: z.enum(['0', '1']).default('0'),
  /** End-of-night "Tonight's winners" timeline: games per page (owner default 6, 2026-12-09). */
  /** /admin verified backups (2026-12-09): folder OUTSIDE the repo. Unset → <repo parent>/_backups. */
  ADMIN_BACKUP_ROOT: z.string().trim().optional(),
  END_NIGHT_GAMES_PER_PAGE: z.coerce.number().int().min(1).max(12).default(6),
  /**
   * Host/admin sign-in (decided 2026-12-08): salted scrypt hash of the passphrase, made with
   * `pnpm host:passphrase`. Never the passphrase itself. Unset → host sign-in is disabled.
   */
  HOST_PASSPHRASE_HASH: z
    .string()
    .regex(/^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/, 'HOST_PASSPHRASE_HASH must be produced by pnpm host:passphrase')
    .optional(),
  /** Host session lifetime and idle timeout (minutes). */
  HOST_SESSION_TTL_MINUTES: z.coerce.number().int().min(5).max(7 * 24 * 60).default(720),
  HOST_SESSION_IDLE_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(120),
  /** Failed host sign-in attempts allowed per 15 minutes (per client address). */
  HOST_LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
  /** Lifetime of a pending approval (first claim, take-over, transfer), seconds. */
  APPROVAL_TTL_SECONDS: z.coerce.number().int().min(10).max(3600).default(120),
  /** Socket commands allowed per socket per 10 seconds. */
  SOCKET_RATE_LIMIT: z.coerce.number().int().min(5).max(10000).default(60),
  /** Optional JSON overriding any photo limit, e.g. {"meme":{"maxBytes":800000}}. Defaults: photo-limits.ts. */
  PHOTO_LIMITS: z.string().optional(),
});

/**
 * Adds the resolved database (MONGODB_DB + DATABASE_KIND) and the resolved photo limits,
 * rejecting unsafe or invalid combinations.
 */
export const envSchema = baseSchema.transform((env, ctx) => {
  let target;
  try {
    target = resolveDatabaseTarget(env);
  } catch (error) {
    ctx.addIssue({ code: 'custom', path: ['MONGODB_URI'], message: error instanceof Error ? error.message : String(error) });
    return z.NEVER;
  }
  let photoLimits;
  try {
    photoLimits = resolvePhotoLimits(env.PHOTO_LIMITS);
  } catch (error) {
    ctx.addIssue({ code: 'custom', path: ['PHOTO_LIMITS'], message: error instanceof Error ? error.message : String(error) });
    return z.NEVER;
  }
  if (env.BB_SYNTHETIC_GAMES === '1' && (target.kind !== 'synthetic' || env.NODE_ENV === 'production')) {
    ctx.addIssue({ code: 'custom', path: ['BB_SYNTHETIC_GAMES'], message: 'the synthetic test game is only allowed with DATA_SET=synthetic outside production' });
    return z.NEVER;
  }
  let phoneWebUrl: string | null = null;
  if (env.PHONE_WEB_URL) {
    const problem = phoneWebUrlProblem(env.PHONE_WEB_URL, env.WEB_ORIGINS, env.NIGHT_MODE);
    if (problem) {
      ctx.addIssue({ code: 'custom', path: ['PHONE_WEB_URL'], message: problem });
      return z.NEVER;
    }
    phoneWebUrl = new URL(env.PHONE_WEB_URL).origin;
  }
  return { ...env, PHONE_WEB_ORIGIN: phoneWebUrl, MONGODB_DB: target.dbName, DATABASE_KIND: target.kind as DatabaseKind, PHOTO_LIMITS_RESOLVED: photoLimits };
});

export type Env = z.infer<typeof envSchema>;

/** True for private (RFC 1918) IPv4 addresses — a home Wi-Fi, never the internet. */
export function isPrivateIPv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([m[1], m[2], m[3], m[4]].some((x) => Number(x) > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Why PHONE_WEB_URL is not acceptable, or null. */
export function phoneWebUrlProblem(raw: string, webOrigins: string[], mode: 'laptop' | 'cloud'): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'PHONE_WEB_URL must be a full URL such as http://192.168.1.20:3000';
  }
  if (!/^https?:$/.test(url.protocol)) return 'PHONE_WEB_URL must start with http:// or https://';
  if (!webOrigins.includes(url.origin)) return `PHONE_WEB_URL (${url.origin}) must also be listed in WEB_ORIGINS`;
  if (mode === 'laptop' && !isPrivateIPv4(url.hostname) && url.hostname !== 'localhost') return 'In laptop mode PHONE_WEB_URL must be a private Wi-Fi address (10.x, 172.16–31.x or 192.168.x)';
  return null;
}

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`).join('\n');
    throw new Error(`Invalid server environment:\n${issues}`);
  }
  return parsed.data;
}

/** Strips credentials from a Mongo URI so it can be logged safely. */
export function redactMongoUri(uri: string): string {
  return uri.replace(/\/\/[^@/]+@/, '//***@');
}
