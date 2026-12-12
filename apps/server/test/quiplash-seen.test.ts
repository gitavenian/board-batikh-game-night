import { describe, expect, it } from 'vitest';
import { ContentHistoryService } from '../src/modules/selection/content-history.service';
import { newDeckState } from '../src/modules/selection/deck';

/** Quiplash owner-only Test Night Seen persistence (owner brief 2026-12-12). Fake models, synthetic ids. */
describe('Quiplash Seen persistence', () => {
  const ADMIN = '64b000000000000000000001';
  const OTHER = '64b000000000000000000002';
  const CARD = '64b0000000000000000000c1';
  const PT = '64b0000000000000000000a1';
  const lean = <T>(v: T) => ({ lean: async () => v, limit: () => ({ lean: async () => v }) });
  const make = (isTest: boolean | null) => {
    const marks: { card: string; players: string[] }[] = [];
    const tracking = { markSeen: async (card: string, players: string[]) => (marks.push({ card: String(card), players: players.map(String) }), { added: players.length }), markAsked: async () => ({ added: 0 }) };
    const svc = new ContentHistoryService(
      { findById: () => lean({ night: 'n1' }) } as never,
      { insertMany: async () => [] } as never,
      { updateOne: async () => ({}) } as never,
      tracking as never,
      { findById: () => lean(isTest === null ? null : { isTest }) } as never,
      { find: () => lean([{ _id: ADMIN }]) } as never,
    );
    return { svc, marks };
  };
  const deck = () => ({ ...newDeckState(), seenAdded: [{ card: CARD, players: [ADMIN, OTHER] }] });

  it('Test Night: only the admin player gets the Quiplash Seen mark', async () => {
    const { svc, marks } = make(true);
    await svc.persistDeck({ playthrough: PT, game: 'quiplash', deck: deck() as never, storedNameHistory: {} });
    expect(marks).toEqual([{ card: CARD, players: [ADMIN] }]);
  });
  it('Real Night: no Quiplash Seen for anyone (Sounds Fishy keeps its own rule: everyone)', async () => {
    const q = make(false);
    await q.svc.persistDeck({ playthrough: PT, game: 'quiplash', deck: deck() as never, storedNameHistory: {} });
    expect(q.marks).toEqual([{ card: CARD, players: [] }]);
    const f = make(false);
    await f.svc.persistDeck({ playthrough: PT, game: 'fishy', deck: deck() as never, storedNameHistory: {} });
    expect(f.marks).toEqual([{ card: CARD, players: [ADMIN, OTHER] }]);
  });
});
