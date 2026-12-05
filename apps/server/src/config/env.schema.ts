import { z } from 'zod';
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
});

/** Adds the resolved database (MONGODB_DB + DATABASE_KIND), rejecting unsafe combinations. */
export const envSchema = baseSchema.transform((env, ctx) => {
  try {
    const target = resolveDatabaseTarget(env);
    return { ...env, MONGODB_DB: target.dbName, DATABASE_KIND: target.kind as DatabaseKind };
  } catch (error) {
    ctx.addIssue({ code: 'custom', path: ['MONGODB_URI'], message: error instanceof Error ? error.message : String(error) });
    return z.NEVER;
  }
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
