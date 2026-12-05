import type { Model, Types } from 'mongoose';
import { LIVE_STATE_KEY, type LiveStateDoc } from '../night/schemas/live-state.schema';
import type { LiveGame } from './engine';

/** Where the running game is saved after every action (crash resume, design.md Topic 1/9). */
export interface LiveStateStore {
  save(live: LiveGame): Promise<void>;
  load(): Promise<LiveGame | null>;
  clear(): Promise<void>;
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

/** MongoDB store: one LiveState document (key "current"), overwritten after every action. */
export class MongoLiveStateStore implements LiveStateStore {
  constructor(
    private readonly model: Model<LiveStateDoc>,
    private readonly nightId: Types.ObjectId,
  ) {}

  async save(live: LiveGame): Promise<void> {
    await this.model.updateOne(
      { key: LIVE_STATE_KEY },
      { $set: { night: this.nightId, version: live.version, state: JSON.parse(JSON.stringify({ game: live })), savedAt: new Date(live.updatedAt) } },
      { upsert: true },
    );
  }

  async load(): Promise<LiveGame | null> {
    const doc = await this.model.findOne({ key: LIVE_STATE_KEY }).lean();
    const state = doc?.state as { game?: LiveGame } | undefined;
    return state?.game ?? null;
  }

  async clear(): Promise<void> {
    await this.model.deleteOne({ key: LIVE_STATE_KEY });
  }
}
