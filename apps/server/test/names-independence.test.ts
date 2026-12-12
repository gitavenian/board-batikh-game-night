import { describe, expect, it } from 'vitest';
import { seededRng } from '../src/modules/engine';
import { drawCards, newDeckState, pickDraw, showDraw } from '../src/modules/selection/deck';
import { EMPTY_RESTRICTIONS, type CompiledRestrictions, type ContentSnapshot, type DeckState, type SnapshotCard } from '../src/modules/selection/types';

/**
 * Owner review 2026-12-12 — personal cards in a CAH hand: every card resolves its player names
 * INDEPENDENTLY. Two cards naming the same player by chance is legitimate; one card never forces
 * another; a repeated placeholder within one card stays the same person; numbered placeholders are
 * different people; restrictions stay enforced; a card's visible names never change once dealt.
 * No hand-wide uniqueness rule. SYNTHETIC players and cards only.
 */
describe('personal-card names are resolved per card', () => {
  const P = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
  const NAME = (id: string) => `Synth${id.toUpperCase()}`;
  const white = (i: number, text: string, slots: number[]): SnapshotCard => ({ id: `w${i}`, cardId: `SY-W${i}`, game: 'cah', cardType: 'white', language: 'en', tone: 'general', fields: { text }, fillTiming: null, translationAr: null, slots });
  const snap = (cards: SnapshotCard[], restrictions: CompiledRestrictions = EMPTY_RESTRICTIONS): ContentSnapshot => ({
    game: 'cah',
    playthroughId: 'pt',
    players: P.map((id) => ({ id, names: { en: NAME(id), ar: NAME(id) }, pronoun: 'he' })),
    cards,
    restrictions,
    recentShown: [],
    shownTonight: [],
    nameHistory: {},
    seenBy: {},
    askedAbout: {},
  });
  const named = (text: string) => P.filter((p) => text.includes(NAME(p)));
  /** Deals one hand card at a time, exactly as games/judge/hand.ts does (count 1, turn player, byCard). */
  const dealHand = (s: ContentSnapshot, deck: DeckState, owner: string, size: number, rng: ReturnType<typeof seededRng>) => {
    const texts: string[] = [];
    for (let k = 0; k < size; k += 1) {
      const r = drawCards(s, deck, { cardTypes: ['white'], count: 1, turnPlayer: owner, deferNames: 'byCard' }, rng);
      if (!r.ok) break;
      deck = pickDraw(s, r.state, r.draws[0]!.drawId)!;
      texts.push(r.draws[0]!.display.text!);
    }
    return { deck, texts };
  };

  it('two personal cards in one hand name the same player at the independent-chance rate (~1/6 with 6 players) — never forced apart or together', () => {
    const cards = Array.from({ length: 400 }, (_, i) => white(i, `{player} did synthetic thing ${i}.`, [1]));
    const s = snap(cards);
    let pairs = 0;
    let same = 0;
    for (let seed = 1; seed <= 300; seed += 1) {
      const rng = seededRng(seed);
      const { texts } = dealHand(s, newDeckState(), 'p1', 7, rng);
      const who = texts.map((t) => named(t)[0]);
      for (let a = 0; a < who.length; a += 1) for (let b = a + 1; b < who.length; b += 1) {
        pairs += 1;
        if (who[a] === who[b]) same += 1;
      }
    }
    const rate = same / pairs;
    // independent uniform choice → 1/6 ≈ 0.167; a hand-wide uniqueness rule would give 0
    expect(pairs).toBeGreaterThan(6000);
    expect(rate).toBeGreaterThan(0.13);
    expect(rate).toBeLessThan(0.2);
    // and every player gets named
    const all = new Set<string>();
    for (let seed = 1; seed <= 20; seed += 1) for (const t of dealHand(s, newDeckState(), 'p1', 7, seededRng(seed)).texts) all.add(named(t)[0]!);
    expect(all.size).toBe(P.length);
  });

  it('a repeated {player} inside one card is the same person; {player} and {player2} are different people', () => {
    const cards = [...Array.from({ length: 60 }, (_, i) => white(i, `{player} told {player} about thing ${i}.`, [1])), ...Array.from({ length: 60 }, (_, i) => white(100 + i, `{player} versus {player2} round ${i}.`, [1, 2]))];
    const s = snap(cards);
    for (let seed = 1; seed <= 40; seed += 1) {
      const { texts } = dealHand(s, newDeckState(), 'p2', 7, seededRng(seed));
      for (const t of texts) {
        const n = named(t);
        if (t.includes('told')) {
          expect(n).toHaveLength(1);
          expect(t.split(NAME(n[0]!)).length - 1).toBe(2);
        } else {
          expect(n).toHaveLength(2);
        }
      }
    }
  });

  it('restrictions stay enforced per card (a card never names a player restricted on it)', () => {
    const cards = Array.from({ length: 80 }, (_, i) => white(i, `{player} restricted synthetic ${i}.`, [1]));
    const restrictions: CompiledRestrictions = { ...EMPTY_RESTRICTIONS, notNamed: Object.fromEntries(cards.map((c, i) => [c.id, [P[i % P.length]!]])) };
    const s = snap(cards, restrictions);
    for (let seed = 1; seed <= 40; seed += 1) {
      let deck = newDeckState();
      for (let k = 0; k < 7; k += 1) {
        const r = drawCards(s, deck, { cardTypes: ['white'], count: 1, turnPlayer: 'p3', deferNames: 'byCard' }, seededRng(seed * 31 + k));
        if (!r.ok) break;
        const d = r.draws[0]!;
        const idx = Number(d.card.slice(1));
        expect(named(d.display.text!)).not.toContain(P[idx % P.length]);
        deck = pickDraw(s, r.state, d.drawId)!;
      }
    }
  });

  it('dealing more cards never changes a card already in the hand; showing it keeps the same visible names', () => {
    const cards = Array.from({ length: 50 }, (_, i) => white(i, `{player} stable synthetic ${i}.`, [1]));
    const s = snap(cards);
    const rng = seededRng(99);
    let deck = newDeckState();
    const first = drawCards(s, deck, { cardTypes: ['white'], count: 1, turnPlayer: 'p1', deferNames: 'byCard' }, rng);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const d = first.draws[0]!;
    deck = pickDraw(s, first.state, d.drawId)!;
    const text = d.display.text!;
    for (let k = 0; k < 6; k += 1) {
      const r = drawCards(s, deck, { cardTypes: ['white'], count: 1, turnPlayer: 'p1', deferNames: 'byCard' }, rng);
      if (!r.ok) break;
      deck = pickDraw(s, r.state, r.draws[0]!.drawId)!;
      expect(deck.draws[d.drawId]!.display.text).toBe(text);
    }
    const shown = showDraw(s, deck, d.drawId) ?? deck;
    expect(shown.draws[d.drawId]!.display.text).toBe(text);
  });
});
