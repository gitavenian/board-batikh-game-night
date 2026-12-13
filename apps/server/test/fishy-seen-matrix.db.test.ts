import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { createLiveGame, dispatch, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { fishyGame, PRACTICE_QUESTIONS, type FishyState } from '../src/modules/games/fishy/fishy';
import { TrackingService } from '../src/modules/night/tracking.service';
import { ContentHistoryService } from '../src/modules/selection/content-history.service';
import { ContentSnapshotService } from '../src/modules/selection/content-snapshot.service';
import { RestrictionService } from '../src/modules/selection/restriction.service';
import type { ContentSnapshot } from '../src/modules/selection/types';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/**
 * ADM-05 (2026-12-14): what Sounds Fishy actually records in Seen, end to end — the real module draws from a
 * snapshot built from the database, then ContentHistoryService persists the deck exactly as the game runner
 * does after every accepted action. Cases: Real Night, Test Night, Test Night without the admin player,
 * practice mode, a Personal question, and the unpicked option. SYNTHETIC players and questions only.
 */
const mongoUp = inject('mongoAvailable');

describe.skipIf(!mongoUp)('Sounds Fishy Seen recording matrix (ADM-05, throwaway DB)', () => {
  let conn: mongoose.Connection;
  let m: Record<string, mongoose.Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  let history: ContentHistoryService;
  let snapshots: ContentSnapshotService;
  const P: Record<string, string> = {};
  let pack = '';
  const now = 7_000_000;

  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    await Promise.all(Object.values(conn.models).map((x) => x.init()));
    m = conn.models as never;
    const tracking = new TrackingService(m.Seen as never, m.Asked as never);
    history = new ContentHistoryService(m.Playthrough as never, m.CardShown as never, m.CardNameHistory as never, tracking, m.Night as never, m.Player as never);
    const restrictions = new RestrictionService(m.Restriction as never, m.Player as never, m.Card as never);
    snapshots = new ContentSnapshotService(m.Pack as never, m.Card as never, m.Player as never, m.Seen as never, m.Asked as never, m.Settings as never, history, restrictions);
    for (const [i, k] of ['admin', 'b', 'c', 'd', 'e'].entries()) P[k] = String((await m.Player!.create({ key: `syn-m-${k}`, names: { en: `Synthetic ${i}` }, color: `#10101${i}`, pronoun: 'he', isAdmin: k === 'admin' }))._id);
    pack = String((await m.Pack!.create({ name: 'Sounds Fishy - English - Synthetic', game: 'fishy', language: 'en', style: 'Synthetic', enabled: true }))._id);
    for (let i = 1; i <= 12; i++) await m.Card!.create({ cardId: `SY-M${String(i).padStart(3, '0')}`, pack, game: 'fishy', cardType: 'question', text: `Synthetic matrix question ${i}?`, answer: `Synthetic answer ${i}` });
  });
  afterAll(async () => {
    if (conn) await dropAndClose(conn);
  });

  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const run = (live: LiveGame<FishyState>, actor: Actor, cmd: EngineCommand, content: ContentSnapshot) => {
    const r = dispatch(fishyGame, live, actor, cmd, { now, rng: seededRng(3), content });
    if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
    return r.live;
  };

  /** Records a night (isTest decides the Seen rule) + playthrough, builds the snapshot, starts Fishy with `players` (first = first Guesser). */
  async function setup(isTest: boolean, players: string[], settings: Record<string, unknown> = {}) {
    const night = String((await m.Night!.collection.insertOne({ status: 'ended', isTest, players: players.map((p) => new Types.ObjectId(p)), gamesPlayed: [] })).insertedId);
    const playthrough = String(new Types.ObjectId());
    const built = await snapshots.build({ game: 'fishy', night, playthrough, players, packs: [{ pack }] });
    if (!built.ok) throw new Error(`snapshot: ${built.issues.join(',')}`);
    await history.startPlaythrough({ id: playthrough, game: 'fishy', night, players });
    const content = built.snapshot;
    let live = createLiveGame(fishyGame, { players, joinOrder: players, starter: players[0]!, settings: { thinkSeconds: 15, writeSeconds: 30, options: 2, showExample: true, scoreboardEvery: '1', ...settings }, isTest }, { now, rng: seededRng(3), content });
    live = run(live, pl(players[0]!), { type: 'next' }, content); // intro → the Guesser's private options
    const persist = () => history.persistDeck({ playthrough, game: 'fishy', deck: fishyGame.deck!(live.state)!, storedNameHistory: {} });
    return { night, content, get live() { return live; }, set live(v) { live = v; }, persist };
  }
  const cardOf = (s: FishyState, drawId: string) => s.deck!.draws[drawId]!.card;
  const seenOf = async (card: string) => (await m.Seen!.find({ card: new Types.ObjectId(card) }, { player: 1 }).lean()).map((x) => String(x.player)).sort();
  const all = () => ['admin', 'b', 'c', 'd', 'e'].map((k) => P[k]!);

  it('Real Night: the PICKED question is Seen for everyone playing; the unpicked option is not Seen for anyone', async () => {
    const g = await setup(false, all());
    const [picked, other] = g.live.state.offers;
    const pickedCard = cardOf(g.live.state, picked!);
    const otherCard = cardOf(g.live.state, other!);
    g.live = run(g.live, pl(P.admin!), { type: 'gameAction', action: { type: 'pick', drawId: picked } }, g.content);
    await g.persist();
    expect(await seenOf(pickedCard)).toEqual(all().sort());
    expect(await seenOf(otherCard)).toEqual([]);
  });

  it('Test Night with the admin player playing: the picked question is Seen for the admin player ONLY', async () => {
    const g = await setup(true, all());
    const [picked, other] = g.live.state.offers;
    const pickedCard = cardOf(g.live.state, picked!);
    const otherCard = cardOf(g.live.state, other!);
    g.live = run(g.live, pl(P.admin!), { type: 'gameAction', action: { type: 'pick', drawId: picked } }, g.content);
    await g.persist();
    expect(await seenOf(pickedCard)).toEqual([P.admin]);
    expect(await seenOf(otherCard)).toEqual([]); // the admin "viewed" it as an option, but options are never Seen
    // also when another player is the Guesser (the admin just watches the question as a fish)
    const g2 = await setup(true, [P.b!, P.admin!, P.c!, P.d!]);
    const p2 = g2.live.state.offers[0]!;
    const card2 = cardOf(g2.live.state, p2);
    g2.live = run(g2.live, pl(P.b!), { type: 'gameAction', action: { type: 'pick', drawId: p2 } }, g2.content);
    await g2.persist();
    expect(await seenOf(card2)).toEqual([P.admin]);
  });

  it('Test Night WITHOUT the admin player in the game: nothing is Seen (other players keep their real-night history only)', async () => {
    const g = await setup(true, [P.b!, P.c!, P.d!, P.e!]);
    const picked = g.live.state.offers[0]!;
    const card = cardOf(g.live.state, picked);
    g.live = run(g.live, pl(P.b!), { type: 'gameAction', action: { type: 'pick', drawId: picked } }, g.content);
    await g.persist();
    expect(await seenOf(card)).toEqual([]);
  });

  it('Practice mode (Test Night only): the three synthetic practice questions are never cards and never Seen', async () => {
    const before = await m.Seen!.countDocuments();
    const g = await setup(true, all(), { practice: true });
    expect(g.live.state.practice).toBe(true);
    expect(g.live.state.offers).toEqual(PRACTICE_QUESTIONS.map((q) => q.id));
    g.live = run(g.live, pl(P.admin!), { type: 'gameAction', action: { type: 'pick', drawId: PRACTICE_QUESTIONS[0]!.id } }, g.content);
    expect(g.live.state.question!.kind).toBe('practice');
    await g.persist();
    expect(await m.Seen!.countDocuments()).toBe(before);
  });

  it('a Personal question (written live) is never Seen; the offered options go back unseen', async () => {
    const before = await m.Seen!.countDocuments();
    const g = await setup(false, all());
    g.live = run(g.live, pl(P.admin!), { type: 'gameAction', action: { type: 'personal' } }, g.content);
    const writer = g.live.state.writer!;
    g.live = run(g.live, pl(writer), { type: 'submit', payload: { question: 'Synthetic personal question?', answer: 'Synthetic personal answer' } }, g.content);
    await g.persist();
    expect(await m.Seen!.countDocuments()).toBe(before);
  });
});
