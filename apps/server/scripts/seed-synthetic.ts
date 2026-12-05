/**
 * Seeds SYNTHETIC players, games, packs and cards into a dev/test database.
 * Idempotent (upserts by natural keys). Refuses any database whose name doesn't end in _dev or
 * start with board_batikh_test_, so it can never touch the real night database.
 */
import mongoose from 'mongoose';
import { validateEnv, redactMongoUri } from '../src/config/env.schema';
import { registerModels } from '../src/database/models';
import { SYNTHETIC_CARDS, SYNTHETIC_GAMES, SYNTHETIC_PACKS, SYNTHETIC_PLAYERS } from '../test/fixtures/synthetic';
import { loadLocalEnv } from './load-env';

async function main(): Promise<void> {
  loadLocalEnv();
  const env = validateEnv(process.env);
  const conn = await mongoose.createConnection(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 }).asPromise();
  try {
    if (!/(_dev$|^board_batikh_test_)/.test(conn.name)) {
      throw new Error(`Refusing to seed database "${conn.name}" (only *_dev or board_batikh_test_* allowed)`);
    }
    console.log(`Seeding synthetic data into ${redactMongoUri(env.MONGODB_URI)}`);
    registerModels(conn);
    const { Player, Game, Pack, Card } = conn.models as Record<string, mongoose.Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    await Promise.all([Player!.init(), Game!.init(), Pack!.init(), Card!.init()]);

    for (const p of SYNTHETIC_PLAYERS) {
      await Player!.findOneAndUpdate({ 'names.en': p.names.en }, p, { upsert: true, runValidators: true, setDefaultsOnInsert: true });
    }
    for (const g of SYNTHETIC_GAMES) {
      await Game!.findOneAndUpdate({ key: g.key }, g, { upsert: true, runValidators: true });
    }
    let cards = 0;
    for (const packDef of SYNTHETIC_PACKS) {
      const pack = await Pack!.findOneAndUpdate({ name: packDef.name }, packDef, { upsert: true, returnDocument: 'after', runValidators: true });
      for (const card of SYNTHETIC_CARDS[packDef.name] ?? []) {
        const doc = { ...card, pack: pack._id, game: packDef.game };
        const existing = await Card!.findOne({ pack: pack._id, cardId: card.cardId });
        if (existing) existing.set(doc);
        await (existing ?? new Card!(doc)).save();
        cards += 1;
      }
    }
    console.log(`OK — ${SYNTHETIC_PLAYERS.length} players, ${SYNTHETIC_GAMES.length} games, ${SYNTHETIC_PACKS.length} packs, ${cards} cards.`);
  } finally {
    await conn.close();
  }
}

main().catch((error: unknown) => {
  console.error(`Seed FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
