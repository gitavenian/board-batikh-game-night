import type { TestProject } from 'vitest/node';
import { isMongoAvailable } from './helpers/mongo';

/** Checks once whether local MongoDB is reachable; DB suites skip (not pass) when it isn't. */
export default async function setup(project: TestProject): Promise<void> {
  const available = await isMongoAvailable();
  if (!available) console.warn('[tests] Local MongoDB not reachable — DB-backed suites will be SKIPPED.');
  project.provide('mongoAvailable', available);
}

declare module 'vitest' {
  export interface ProvidedContext {
    mongoAvailable: boolean;
  }
}
