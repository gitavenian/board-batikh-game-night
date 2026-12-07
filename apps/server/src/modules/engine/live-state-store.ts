import type { Model, Types } from 'mongoose';
import { LIVE_STATE_KEY, type LiveStateDoc } from '../night/schemas/live-state.schema';
import type { LiveGame } from './engine';

/** Where the running game is saved after every action (crash resume, design.md Topic 1/9). */
export interface LiveStateStore {
  save(live: LiveGame): Promise<void>;
  load(): Promise<LiveGame | null>;
  clear(): Promise<void>;
}

/** A save that is older than (or as old as) the stored one, for another night, or after the night ended. */
export class StaleLiveStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleLiveStateError';
  }
}

export class InMemoryLiveStateStore implements LiveStateStore {
  private saved: string | null = null;
  saves = 0;
  async save(live: LiveGame): Promise<void> {
    this.saved = JSON.stringify(live); // round-trip through JSON like the database would
    this.saves += 1;
  }
  async load(): Promise<LiveGame | null> {
    return this.saved ? (JSON.parse(this.saved) as LiveGame) : null;
  }
  async clear(): Promise<void> {
    this.saved = null;
  }
}

/**
 * MongoDB store (decided 2026-12-08): ONE LiveState document (key "current") that belongs to ONE
 * night. Saves are atomic conditional writes — `{ key, night, version < new }` — so stale or delayed
 * saves are rejected. The document is only CREATED while its night is open and not ending, and the
 * night is re-checked right after creating it, so a delayed save can never bring back an ended
 * night's game (End night clears it; startup recovery removes leftovers).
 */
export class MongoLiveStateStore implements LiveStateStore {
  constructor(
    private readonly model: Model<LiveStateDoc>,
    private readonly nights: Model<unknown>,
    private readonly nightId: Types.ObjectId,
  ) {}

  private async nightIsActive(): Promise<boolean> {
    return !!(await this.nights.exists({ _id: this.nightId, status: 'open', ending: null }));
  }

  async save(live: LiveGame): Promise<void> {
    const fields = { version: live.version, state: JSON.parse(JSON.stringify({ game: live })) as unknown, savedAt: new Date(live.updatedAt) };
    const updated = await this.model.updateOne({ key: LIVE_STATE_KEY, night: this.nightId, version: { $lt: live.version } }, { $set: fields });
    if (updated.matchedCount === 1) return;

    const existing = await this.model.findOne({ key: LIVE_STATE_KEY }, { night: 1, version: 1 }).lean<{ night: Types.ObjectId; version: number }>();
    if (existing) {
      throw new StaleLiveStateError(
        String(existing.night) === String(this.nightId)
          ? `stale save: version ${live.version} is not newer than the stored version ${existing.version}`
          : 'the live state belongs to another night',
      );
    }
    if (!(await this.nightIsActive())) throw new StaleLiveStateError('the night is not open (ended, ending or missing)');
    try {
      await this.model.create({ key: LIVE_STATE_KEY, night: this.nightId, ...fields });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new StaleLiveStateError('another save created the live state first');
      throw error;
    }
    if (!(await this.nightIsActive())) {
      await this.model.deleteOne({ key: LIVE_STATE_KEY, night: this.nightId, version: live.version });
      throw new StaleLiveStateError('the night ended while saving');
    }
  }

  async load(): Promise<LiveGame | null> {
    const doc = await this.model.findOne({ key: LIVE_STATE_KEY, night: this.nightId }).lean();
    const state = doc?.state as { game?: LiveGame } | undefined;
    return state?.game ?? null;
  }

  async clear(): Promise<void> {
    await this.model.deleteOne({ key: LIVE_STATE_KEY, night: this.nightId });
  }
}
