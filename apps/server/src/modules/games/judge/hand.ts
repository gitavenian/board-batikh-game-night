import type { RejectionCode } from '@board-batikh/shared';
import type { GameContext } from '../../engine';
import { nextInJoinOrder, shuffle } from '../../engine';
import { fillTemplate, parseTemplate } from '../../content/templates';
import { discardDraw, drawCards, releaseDraw } from '../../selection/deck';
import type { DeckState, NameAssignment } from '../../selection/types';
import { detect, writtenWhiteIssue } from '../cah/cah-rules';

/**
 * Shared "judge + private hands" mechanics (Cards Against Humanity and What Do You Meme — decisions.md
 * §11: "Same engine as Cards Against Humanity"). Pure functions over any state that carries these
 * fields; each game keeps its own prompt (black card / photo), stages and views.
 *
 *  - private hands dealt one draw per card (playing one never releases the rest), refilled after rounds;
 *  - "blank cards in the deck" write mode (blank cards dealt among the real ones) or the always-on slot;
 *  - free hand swap (on/off + number of swaps; never the judge, never after submitting);
 *  - answer entries (dealt card or written answer) with shape / hand checks;
 *  - judge rotation (round winner judges next, else the next player in join order).
 */

export type WriteMode = 'slot' | 'blanks';

/** A card in a private hand: a dealt card (draw) or a blank card ("blank cards in the deck" mode). */
export interface HandCard {
  id: string;
  kind: 'card' | 'blank';
}

export interface HandState {
  players: string[];
  joinOrder: string[];
  judge: string;
  roundWinner: string | null;
  handSize: number;
  writeMode: WriteMode;
  swapHand: boolean;
  swaps: number;
  deck: DeckState | null;
  hands: Record<string, HandCard[]>;
  swapsUsed: Record<string, number>;
  blanksLeft: number;
  blankSeq: number;
  whitePool: number;
  whitesDealt: number;
}

/** Deals one card (or a blank card in "blank cards" mode) to `player`. Null when nothing is left. */
export function dealOne<S extends HandState>(s: S, player: string, ctx: GameContext, cardTypes: string[]): S | null {
  const whitesLeft = Math.max(0, s.whitePool - s.whitesDealt);
  if (s.writeMode === 'blanks' && s.blanksLeft > 0 && ctx.rng.next() < s.blanksLeft / (s.blanksLeft + whitesLeft)) {
    const card: HandCard = { id: `b${s.blankSeq + 1}`, kind: 'blank' };
    return { ...s, blankSeq: s.blankSeq + 1, blanksLeft: s.blanksLeft - 1, hands: { ...s.hands, [player]: [...(s.hands[player] ?? []), card] } };
  }
  if (!ctx.content || !s.deck) return null;
  // one draw per card → each hand card is its own offer (playing one never releases the rest of the hand)
  const r = drawCards(ctx.content, s.deck, { cardTypes, count: 1, turnPlayer: player, deferNames: 'byCard' }, ctx.rng);
  if (!r.ok) {
    if (s.writeMode === 'blanks' && s.blanksLeft > 0) return dealOne({ ...s, whitePool: s.whitesDealt }, player, ctx, cardTypes); // only blanks remain
    return null;
  }
  const card: HandCard = { id: r.draws[0]!.drawId, kind: 'card' };
  return { ...s, deck: r.state, whitesDealt: s.whitesDealt + 1, hands: { ...s.hands, [player]: [...(s.hands[player] ?? []), card] } };
}

/** Fills hands up to the hand size (players in the given order). Stops quietly when the cards run out. */
export function refill<S extends HandState>(s: S, who: readonly string[], ctx: GameContext, cardTypes: string[]): S {
  let next = s;
  for (const p of who) {
    while ((next.hands[p] ?? []).length < next.handSize) {
      const dealt = dealOne(next, p, ctx, cardTypes);
      if (!dealt) return next;
      next = dealt;
    }
  }
  return next;
}

export function nonJudges(s: HandState): string[] {
  return s.players.filter((p) => p !== s.judge);
}

/** Can this player answer at all this round (a card in hand, or the always-on write slot)? */
export function canPlay(s: HandState, p: string): boolean {
  return s.writeMode === 'slot' || (s.hands[p] ?? []).length > 0;
}

/** The next judge: the round winner (still playing), otherwise the next player in join order. */
export function nextJudge(s: HandState): string {
  if (s.roundWinner && s.players.includes(s.roundWinner)) return s.roundWinner;
  return nextInJoinOrder(s.joinOrder, s.roundWinner ?? s.judge, s.players) ?? s.players[0] ?? s.judge;
}

export function removeFromHand<S extends HandState>(s: S, player: string, used: readonly string[]): S {
  return { ...s, hands: { ...s.hands, [player]: (s.hands[player] ?? []).filter((h) => !used.includes(h.id)) } };
}

/**
 * Free hand swap (decisions.md §7 / §11): a fresh hand, limited swaps, never the judge, never after
 * submitting. Swapped cards never come back this game; discarded blank cards go back into the deck.
 */
export function swapHand<S extends HandState>(s: S, playerId: string, ctx: GameContext, cardTypes: string[], allowedStage: boolean): { ok: true; state: S } | { ok: false; code: RejectionCode } {
  if (!s.swapHand || !allowedStage) return { ok: false, code: 'wrongPhase' };
  if (playerId === s.judge) return { ok: false, code: 'notYourTurn' };
  if (ctx.submitted?.includes(playerId)) return { ok: false, code: 'alreadySubmitted' };
  if ((s.swapsUsed[playerId] ?? 0) >= s.swaps) return { ok: false, code: 'notAllowed' };
  let deck = s.deck;
  for (const h of s.hands[playerId] ?? []) if (h.kind === 'card' && deck) deck = discardDraw(deck, h.id);
  const blanks = (s.hands[playerId] ?? []).filter((h) => h.kind === 'blank').length;
  const next: S = { ...s, deck, blanksLeft: s.blanksLeft + blanks, hands: { ...s.hands, [playerId]: [] }, swapsUsed: { ...s.swapsUsed, [playerId]: (s.swapsUsed[playerId] ?? 0) + 1 } };
  return { ok: true, state: refill(next, [playerId], ctx, cardTypes) };
}

/** A leaving player's private hand goes back to the pool (never shown to anyone). */
export function releaseHand<S extends HandState>(s: S, playerId: string): S {
  let deck = s.deck;
  for (const h of s.hands[playerId] ?? []) if (h.kind === 'card' && deck) deck = releaseDraw(deck, h.id) ?? deck;
  const hands = { ...s.hands };
  delete hands[playerId];
  return { ...s, deck, hands, players: s.players.filter((p) => p !== playerId) };
}

// ───────────────────────────────────────────────────────────── answer entries

export type Entry = { card: string } | { write: string; blank?: string };

export function parseEntries(payload: unknown, max = 2): Entry[] | null {
  const cards = (payload as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards) || cards.length < 1 || cards.length > max) return null;
  const out: Entry[] = [];
  for (const c of cards) {
    if (c && typeof c === 'object' && typeof (c as { card?: unknown }).card === 'string') out.push({ card: (c as { card: string }).card });
    else if (c && typeof c === 'object' && typeof (c as { write?: unknown }).write === 'string') {
      const blank = (c as { blank?: unknown }).blank;
      out.push(typeof blank === 'string' ? { write: (c as { write: string }).write, blank } : { write: (c as { write: string }).write });
    } else return null;
  }
  return out;
}

/** Shape + hand checks for `pick` answers (no content checks). */
export function entriesIssue(s: HandState, player: string, entries: Entry[], pick: number): RejectionCode | null {
  if (entries.length !== pick) return 'invalidPayload';
  const hand = s.hands[player] ?? [];
  const used = new Set<string>();
  for (const e of entries) {
    if ('card' in e) {
      const h = hand.find((x) => x.id === e.card);
      if (!h || h.kind !== 'card' || used.has(e.card)) return 'invalidPayload';
      used.add(e.card);
    } else {
      if (writtenWhiteIssue(e.write, s.players.length)) return 'invalidPayload';
      if (s.writeMode === 'blanks') {
        const h = e.blank ? hand.find((x) => x.id === e.blank) : undefined;
        if (!h || h.kind !== 'blank' || used.has(h.id)) return 'invalidPayload';
        used.add(h.id);
      } else if (e.blank) return 'invalidPayload';
    }
  }
  return null;
}

/** Live-written text with its names filled in (players picked at random, never chosen by the writer). */
export function fillWritten(text: string, names: NameAssignment, ctx: GameContext): string {
  const parsed = parseTemplate(text);
  if (!parsed.slots.length) return text;
  const map = new Map((ctx.content?.players ?? []).map((p) => [p.id, p]));
  const players = Object.fromEntries(
    parsed.slots.map((slot) => {
      const id = names[slot];
      const p = id ? map.get(id) : undefined;
      return [slot, p ? { names: p.names, pronoun: p.pronoun } : { names: { en: 'Someone' }, pronoun: 'he' as const }];
    }),
  );
  return fillTemplate(text, players, detect(text).language);
}

/** Random play from a hand when the timer ran out: shuffled candidate card ids. */
export function shuffledHandCards(s: HandState, player: string, exclude: readonly string[], ctx: GameContext): string[] {
  return shuffle((s.hands[player] ?? []).filter((h) => h.kind === 'card' && !exclude.includes(h.id)).map((h) => h.id), ctx.rng);
}
