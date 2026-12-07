/**
 * The FIRST import of the whole Nest app in a test file is expensive: it loads NestJS, Mongoose,
 * sharp's native library and compiles every app module (measured 4–9 s on a quiet machine, more
 * while other test files and image work run in parallel). Later imports in the same file — even
 * after vi.resetModules() — take tens of milliseconds.
 *
 * Files that start the app call warmUpAppModules() in a beforeAll with APP_WARMUP_TIMEOUT_MS, so
 * that one-time cost has a generous limit while every individual test keeps the normal timeout.
 * The warm-up only loads modules; it starts nothing and touches no database (with no allocated
 * test database the config validation rejects, which the app's config module already handles).
 */
export const APP_WARMUP_TIMEOUT_MS = 60_000;

export async function warmUpAppModules(): Promise<void> {
  await import('../../src/app.module');
  await import('@nestjs/testing');
}
