import { randomInt, type Rng } from '../engine/random';
import type { CompiledRestrictions, NameAssignment } from './types';

/**
 * Player-name assignment under the private restrictions (decisions.md §3 "Personal content
 * restrictions"; handover integration rules). Pure.
 *
 * A DISPLAY is everything shown together (CAH: the black card + the white card(s) played on it).
 * Each part (card) has its own slots — {player} on the black card and {player} on a white card are
 * independent random people (they may be the same person).
 *
 * Rules (never relaxed):
 *  - within one card, different slots are different people;
 *  - named-card rule: a player is never named on a card they are excluded from;
 *  - topic rule: a player linked to one of the card's topics is never named on it;
 *  - duo rule: when the whole display names EXACTLY two distinct people, they must not be a
 *    configured pair (either order). Three or more people → allowed; team formation unaffected;
 *  - a player who is merely playing elsewhere in the game never excludes a card.
 */

export interface DisplayPart {
  card: string;
  slots: readonly number[];
  /** Already visible / accepted names — never changed. null = free (to be assigned). */
  names: NameAssignment | null;
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
export const comboKey = (slots: readonly number[], names: NameAssignment) => slots.map((s) => names[s] ?? '').join(',');

function excludedNamed(r: CompiledRestrictions, card: string): Set<string> {
  const out = new Set(r.notNamed[card] ?? []);
  for (const topic of r.cardTopics[card] ?? []) for (const p of r.topicPlayers[topic] ?? []) out.add(p);
  return out;
}

function topicCovers(r: CompiledRestrictions, card: string, player: string): boolean {
  return (r.cardTopics[card] ?? []).some((topic) => (r.topicPlayers[topic] ?? []).includes(player));
}

/** Who a card would concern at this moment (all optional; the game module fills what applies). */
export interface CardAudience {
  /** Whose turn it is. Only EXPLICIT turn restrictions (notOnTurnOf) apply to the turn holder. */
  turnPlayer?: string | null;
  /** The subject of the card even when the text has no {player} (EAY: the turn's subject). */
  subject?: string | null;
  /** The private recipient of a personal suggestion (EAY help). */
  recipient?: string | null;
}

/**
 * Card-level checks (corrected 2026-12-08):
 *  - explicit turn restriction → never offered on that player's turn;
 *  - the SUBJECT is treated like a named person (named-card rule + topic rule);
 *  - a personal suggestion's RECIPIENT: topic rule + recipient allowlist (an allowlisted card fails
 *    closed without a recipient);
 *  - a topic rule does NOT remove unrelated cards just because it is a restricted player's turn.
 */
export function cardAllowedFor(r: CompiledRestrictions, card: string, who: CardAudience = {}): boolean {
  const { turnPlayer, subject, recipient } = who;
  const only = r.onlyRecipients[card];
  if (only && !(recipient && only.includes(recipient))) return false;
  if (turnPlayer && (r.notOnTurnOf[card] ?? []).includes(turnPlayer)) return false;
  if (subject && ((r.notNamed[card] ?? []).includes(subject) || topicCovers(r, card, subject))) return false;
  if (recipient && topicCovers(r, card, recipient)) return false;
  return true;
}

/** Checks a fully assigned display. */
export function displayValid(r: CompiledRestrictions, parts: readonly { card: string; slots: readonly number[]; names: NameAssignment }[]): boolean {
  const people = new Set<string>();
  for (const part of parts) {
    const used = part.slots.map((s) => part.names[s]);
    if (used.some((p) => !p)) return false;
    if (new Set(used).size !== used.length) return false;
    const banned = excludedNamed(r, part.card);
    if (used.some((p) => banned.has(p!))) return false;
    used.forEach((p) => people.add(p!));
  }
  if (people.size === 2) {
    const [a, b] = [...people] as [string, string];
    if (r.pairs.includes(pairKey(a, b))) return false;
  }
  return true;
}

const ENUMERATION_CAP = 20_000;

/**
 * Every valid assignment of the free parts (in part order), given the fixed ones.
 * Returns one NameAssignment per free part for each solution.
 */
export function validAssignments(r: CompiledRestrictions, players: readonly string[], parts: readonly DisplayPart[], fixedSlots: NameAssignment = {}): NameAssignment[][] {
  const free = parts.map((p, i) => ({ p, i })).filter(({ p }) => p.names === null);
  // Game-fixed slots (EAY: {player} = the subject) apply when exactly one card is being filled.
  const isFixed = (slot: number) => free.length === 1 && fixedSlots[slot] !== undefined;
  const holes = free.flatMap(({ p, i }) => p.slots.filter((slot) => !isFixed(slot)).map((slot) => ({ part: i, slot })));
  const solutions: NameAssignment[][] = [];
  const current = new Map<number, NameAssignment>(
    free.map(({ i, p }) => [i, Object.fromEntries(p.slots.filter(isFixed).map((s) => [s, fixedSlots[s]!]))]),
  );

  const walk = (k: number): void => {
    if (solutions.length >= ENUMERATION_CAP) return;
    if (k === holes.length) {
      const full = parts.map((p, i) => ({ card: p.card, slots: p.slots, names: p.names ?? current.get(i)! }));
      if (displayValid(r, full)) solutions.push(free.map(({ i }) => ({ ...current.get(i)! })));
      return;
    }
    const { part, slot } = holes[k]!;
    const names = current.get(part)!;
    const taken = new Set(Object.values(names));
    for (const player of players) {
      if (taken.has(player)) continue;
      names[slot] = player;
      walk(k + 1);
      delete names[slot];
    }
  };
  walk(0);
  return solutions;
}

/**
 * Several free cards filled together (CAH Pick 2: two "fill at reveal" white cards on one black card).
 * Prefers a solution where no card repeats a used combination; a card whose combinations are all used
 * restarts its history (`reset[i]`). Restrictions are checked over the whole display.
 */
export function chooseJointAssignment(
  r: CompiledRestrictions,
  players: readonly string[],
  parts: readonly DisplayPart[],
  usedByCard: Readonly<Record<string, readonly string[]>>,
  rng: Rng,
): { names: NameAssignment[]; reset: boolean[] } | null {
  const free = parts.filter((p) => p.names === null);
  const all = validAssignments(r, players, parts);
  if (!all.length) return null;
  const unused = (sol: NameAssignment[], i: number) => !(usedByCard[free[i]!.card] ?? []).includes(comboKey(free[i]!.slots, sol[i]!));
  const reset = free.map((p, i) => p.slots.length > 0 && !all.some((sol) => unused(sol, i)));
  const best = all.filter((sol) => sol.every((_, i) => reset[i] || unused(sol, i)));
  const pool = best.length ? best : all;
  return { names: pool[randomInt(rng, pool.length)]!, reset };
}

/**
 * Picks a random valid assignment for ONE free card, avoiding combinations already used on that card.
 * When every valid combination was used, that card's history resets (`reset: true`) — restrictions stay.
 */
export function chooseAssignment(
  r: CompiledRestrictions,
  players: readonly string[],
  parts: readonly DisplayPart[],
  used: readonly string[],
  rng: Rng,
  fixedSlots: NameAssignment = {},
): { names: NameAssignment; reset: boolean } | null {
  const freeIndex = parts.findIndex((p) => p.names === null);
  if (freeIndex === -1) return null;
  const slots = parts[freeIndex]!.slots;
  const all = validAssignments(r, players, parts, fixedSlots).map((s) => s[0]!);
  if (!all.length) return null;
  const usedSet = new Set(used);
  const fresh = all.filter((a) => !usedSet.has(comboKey(slots, a)));
  const pool = fresh.length ? fresh : all;
  return { names: pool[randomInt(rng, pool.length)]!, reset: fresh.length === 0 && slots.length > 0 };
}
