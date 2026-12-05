import type { Connection } from 'mongoose';
import { MODEL_DEFINITIONS } from './models';

/**
 * Index protection (no schema changes, never drops anything, never uses syncIndexes).
 *
 * The schemas declare which indexes must exist (incl. 9 UNIQUE ones that enforce rules like
 * "one open night" and "card ID unique per pack"). Mongoose's `unique` is NOT a validator:
 * only the MongoDB index enforces it. This file compares what the schemas require with what the
 * database really has, and can CREATE the missing ones.
 */

/** Index building on model start-up: on in development/test, off in production. */
export function autoIndexEnabled(nodeEnv: string): boolean {
  return nodeEnv !== 'production';
}

export interface RequiredIndex {
  model: string;
  collection: string;
  /** Key spec in declared order, e.g. { pack: 1, cardId: 1 }. */
  keys: Record<string, 1 | -1 | string>;
  unique: boolean;
  sparse: boolean;
  partialFilterExpression?: Record<string, unknown>;
}

export interface ExistingIndex {
  name: string;
  key: Record<string, unknown>;
  unique?: boolean;
  sparse?: boolean;
  partialFilterExpression?: Record<string, unknown>;
}

export type IndexStatus =
  | { required: RequiredIndex; status: 'ok'; existing: ExistingIndex }
  | { required: RequiredIndex; status: 'missing' }
  /** An index on the same keys exists, but with different options (e.g. not unique). */
  | { required: RequiredIndex; status: 'misconfigured'; existing: ExistingIndex; problems: string[] };

export interface IndexReport {
  database: string;
  results: IndexStatus[];
  /** Indexes in the database that the schemas don't declare — reported, never touched. */
  extra: { collection: string; index: ExistingIndex }[];
  ok: boolean;
}

const keyText = (key: Record<string, unknown>) => JSON.stringify(Object.entries(key));
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Indexes required by the schemas, with their real collection names. `_id` is implicit and skipped. */
export function requiredIndexes(connection: Connection): RequiredIndex[] {
  const out: RequiredIndex[] = [];
  for (const { name, schema } of MODEL_DEFINITIONS) {
    const model = connection.models[name] ?? connection.model(name, schema);
    for (const [keys, options] of schema.indexes()) {
      const opts = options as { unique?: boolean; sparse?: boolean; partialFilterExpression?: Record<string, unknown> };
      out.push({
        model: name,
        collection: model.collection.collectionName,
        keys: keys as RequiredIndex['keys'],
        unique: !!opts.unique,
        sparse: !!opts.sparse,
        ...(opts.partialFilterExpression ? { partialFilterExpression: opts.partialFilterExpression } : {}),
      });
    }
  }
  return out;
}

async function listIndexes(connection: Connection, collection: string): Promise<ExistingIndex[]> {
  const exists = await connection.db!.listCollections({ name: collection }, { nameOnly: true }).hasNext();
  if (!exists) return [];
  return (await connection.db!.collection(collection).listIndexes().toArray()) as ExistingIndex[];
}

/** READ-ONLY: compares required vs existing indexes. */
export async function inspectIndexes(connection: Connection): Promise<IndexReport> {
  const required = requiredIndexes(connection);
  const byCollection = new Map<string, ExistingIndex[]>();
  for (const collection of new Set(required.map((r) => r.collection))) {
    byCollection.set(collection, await listIndexes(connection, collection));
  }

  const results: IndexStatus[] = required.map((req) => {
    const existing = byCollection.get(req.collection)!.find((ix) => keyText(ix.key) === keyText(req.keys));
    if (!existing) return { required: req, status: 'missing' };
    const problems: string[] = [];
    if (!!existing.unique !== req.unique) problems.push(req.unique ? 'should be UNIQUE but is not' : 'is UNIQUE but should not be');
    if (!!existing.sparse !== req.sparse) problems.push(req.sparse ? 'should be sparse' : 'should not be sparse');
    if (!sameJson(existing.partialFilterExpression, req.partialFilterExpression)) {
      problems.push(`partial filter is ${JSON.stringify(existing.partialFilterExpression ?? null)}, expected ${JSON.stringify(req.partialFilterExpression ?? null)}`);
    }
    return problems.length ? { required: req, status: 'misconfigured', existing, problems } : { required: req, status: 'ok', existing };
  });

  const extra: IndexReport['extra'] = [];
  for (const [collection, indexes] of byCollection) {
    for (const index of indexes) {
      if (index.name === '_id_') continue;
      if (!required.some((r) => r.collection === collection && keyText(r.keys) === keyText(index.key))) extra.push({ collection, index });
    }
  }
  return { database: connection.name, results, extra, ok: results.every((r) => r.status === 'ok') };
}

/**
 * Creates ONLY the missing indexes. Never drops or changes an existing index and never touches
 * documents. Misconfigured indexes are left alone (fixing them would need a drop → manual decision).
 * Creating a unique index fails if duplicate data already exists; that failure is returned, not hidden.
 */
export async function createMissingIndexes(connection: Connection): Promise<{ created: string[]; failed: { index: string; error: string }[]; report: IndexReport }> {
  const before = await inspectIndexes(connection);
  const created: string[] = [];
  const failed: { index: string; error: string }[] = [];
  for (const result of before.results) {
    if (result.status !== 'missing') continue;
    const r = result.required;
    const label = describeIndex(r);
    try {
      await connection.db!.collection(r.collection).createIndex(r.keys as Record<string, 1 | -1>, {
        unique: r.unique,
        ...(r.sparse ? { sparse: true } : {}),
        ...(r.partialFilterExpression ? { partialFilterExpression: r.partialFilterExpression } : {}),
      });
      created.push(label);
    } catch (error) {
      failed.push({ index: label, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { created, failed, report: await inspectIndexes(connection) };
}

export function describeIndex(r: RequiredIndex): string {
  const keys = Object.entries(r.keys).map(([field, dir]) => `${field}:${dir}`).join(', ');
  const flags = [r.unique ? 'UNIQUE' : '', r.sparse ? 'sparse' : '', r.partialFilterExpression ? `partial ${JSON.stringify(r.partialFilterExpression)}` : '']
    .filter(Boolean)
    .join(' ');
  return `${r.collection} {${keys}}${flags ? ' ' + flags : ''}`;
}

/** Human-readable report for logs and the db:indexes command. */
export function formatIndexReport(report: IndexReport): string {
  const lines = [`Index check for database "${report.database}":`];
  for (const r of report.results) {
    const mark = r.status === 'ok' ? 'OK          ' : r.status === 'missing' ? 'MISSING     ' : 'MISCONFIGURED';
    lines.push(`  ${mark} ${describeIndex(r.required)}${r.status === 'misconfigured' ? ` — ${r.problems.join('; ')}` : ''}`);
  }
  for (const e of report.extra) lines.push(`  EXTRA (left untouched) ${e.collection} ${e.index.name}`);
  const counts = { ok: 0, missing: 0, misconfigured: 0 };
  for (const r of report.results) counts[r.status] += 1;
  lines.push(`  → ${counts.ok} ok, ${counts.missing} missing, ${counts.misconfigured} misconfigured, ${report.extra.length} extra`);
  return lines.join('\n');
}
