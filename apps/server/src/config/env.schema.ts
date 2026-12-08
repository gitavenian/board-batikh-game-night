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
  return { ...env, MONGODB_DB: target.dbName, DATABASE_KIND: target.kind as DatabaseKind, PHOTO_LIMITS_RESOLVED: photoLimits };
});

export type Env = z.infer<typeof envSchema>;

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
