import { shuffle, type Rng } from '../engine/random';
import { cardAllowedFor, chooseAssignment, chooseJointAssignment, comboKey, displayValid, validAssignments, type DisplayPart } from './names';
import { projectCard } from './projection';
import type { ContentSnapshot, DeckState, DrawRecord, DrawRequest, DrawResult, NameAssignment, SnapshotCard, SnapshotPlayer } from './types';

/**
 * The content deck — pure, synchronous functions over (snapshot, deck state). Game modules call
 * these with `ctx.content` and keep the returned DeckState inside their own state, so the engine's
 * save-after-every-action persists every selected card and assigned name (crash-safe).
 *
 * Order of rules for every draw (approved 2026-12-08):
 *  1. strict: never repeated within this playthrough · excluded cards (Wavelength opener) · Sounds
 *     Fishy Seen · Enough About You Asked · same-night rule where the game asks for it;
 *  2. private restrictions: turn/recipient rules, then a valid name assignment (else the card is
 *     skipped SILENTLY — no marker, no count, no reason);
 *  3. soft: cards shown in the previous N playthroughs are avoided where possible. When no fresh
 *     card is left, that avoidance is lifted and the pool reshuffled. Strict rules and restrictions
 *     are never relaxed;
 *  4. fewer choices when fewer are eligible; none at all → `exhausted` (engine pauses for the
 *     authenticated laptop host).
 */

export function newDeckState(excluded: readonly string[] = []): DeckState {
  return { nextDraw: 1, nextOffer: 1, draws: {}, shown: [], excluded: [...excluded], recentLifted: false, poolResets: 0, namesUsed: {}, namesReset: [], seenAdded: [], askedAdded: [] };
}

/**
 * Copy-on-write: a new top-level state with copied arrays/maps. Draw records are never mutated in
 * place — a changed record is replaced by a copy — so the input state is never modified.
 */
const clone = (s: DeckState): DeckState => ({
  ...s,
  draws: { ...s.draws },
  shown: [...s.shown],
  excluded: [...s.excluded],
  namesUsed: { ...s.namesUsed },
  namesReset: [...s.namesReset],
  seenAdded: [...s.seenAdded],
  askedAdded: [...s.askedAdded],
});

export function playersMap(snap: ContentSnapshot): Map<string, SnapshotPlayer> {
  return new Map(snap.players.map((p) => [p.id, p]));
}

/** Cards by id: drawable cards + pinned cards (referenced by a saved deck, crash recovery only). */
function cardIndex(snap: ContentSnapshot): Map<string, SnapshotCard> {
  return new Map([...(snap.pinned ?? []), ...snap.cards].map((c) => [c.id, c]));
}

/** Name combinations already used on a card (stored history unless reset this playthrough + this playthrough's). */
function usedCombos(snap: ContentSnapshot, state: DeckState, card: string): string[] {
  const stored = state.namesReset.includes(card) ? [] : (snap.nameHistory[card] ?? []);
  return [...stored, ...(state.namesUsed[card] ?? [])];
}

function seenSet(snap: ContentSnapshot, state: DeckState, players: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const p of players) for (const c of snap.seenBy[p] ?? []) out.add(c);
  for (const s of state.seenAdded) if (s.players.some((p) => players.includes(p))) out.add(s.card);
  return out;
}

function askedSet(snap: ContentSnapshot, state: DeckState, subject: string): Set<string> {
  const out = new Set(snap.askedAbout[subject] ?? []);
  for (const a of state.askedAdded) if (a.subject === subject) out.add(a.card);
  return out;
}

/** Strict + turn filters (rules 1 and the card-level part of 2). */
function strictCandidates(snap: ContentSnapshot, state: DeckState, req: DrawRequest): SnapshotCard[] {
  const blocked = new Set([...state.shown, ...state.excluded, ...Object.values(state.draws).filter((d) => d.status === 'offered').map((d) => d.card)]);
  const seen = req.unseenBy?.length ? seenSet(snap, state, req.unseenBy) : null;
  const asked = req.unaskedAbout ? askedSet(snap, state, req.unaskedAbout) : null;
  const tonight = req.notShownTonight ? new Set(snap.shownTonight) : null;
  return snap.cards.filter(
    (c) =>
      req.cardTypes.includes(c.cardType) &&
      !blocked.has(c.id) &&
      !seen?.has(c.id) &&
      !asked?.has(c.id) &&
      !tonight?.has(c.id) &&
      cardAllowedFor(snap.restrictions, c.id, { turnPlayer: req.turnPlayer, subject: req.subject, recipient: req.recipient }),
  );
}

const playerIds = (snap: ContentSnapshot) => snap.players.map((p) => p.id);

export function drawCards(snap: ContentSnapshot, current: DeckState, req: DrawRequest, rng: Rng): DrawResult {
  const state = clone(current);
  const role = req.role ?? 'default';
  const candidates = strictCandidates(snap, state, req);
  const recent = state.recentLifted ? new Set<string>() : new Set(snap.recentShown);
  let fresh = shuffle(candidates.filter((c) => !recent.has(c.id)), rng);
  let stale = shuffle(candidates.filter((c) => recent.has(c.id)), rng);
  if (!fresh.length && stale.length) {
    // Soft pool exhausted → lift the recent-playthrough avoidance and reshuffle (strict rules stay).
    state.recentLifted = true;
    state.poolResets += 1;
    fresh = stale;
    stale = [];
  }

  const players = playerIds(snap);
  const pmap = playersMap(snap);
  const picked: DrawRecord[] = [];
  const offer = state.nextOffer;
  for (const card of [...fresh, ...stale]) {
    if (picked.length >= req.count) break;
    let names: NameAssignment | null = {};
    let resetNames = false;
    if (card.slots.length) {
      const part: DisplayPart = { card: card.id, slots: card.slots, names: null };
      if (req.deferNames === true || (req.deferNames === 'byCard' && card.fillTiming === 'reveal')) {
        if (!validAssignments(snap.restrictions, players, [part], req.fixedNames).length) continue; // silently skipped
        names = null;
      } else {
        const chosen = chooseAssignment(snap.restrictions, players, [part], usedCombos(snap, state, card.id), rng, req.fixedNames);
        if (!chosen) continue; // silently skipped
        names = chosen.names;
        resetNames = chosen.reset;
      }
    }
    const drawId = `d${state.nextDraw++}`;
    const { display, secrets } = projectCard(card, drawId, role, names, pmap);
    const record: DrawRecord = { drawId, card: card.id, cardType: card.cardType, role, names, status: 'offered', offer, display, secrets };
    if (resetNames) record.resetNames = true;
    picked.push(record);
    state.draws[drawId] = record;
  }
  if (!picked.length) return { ok: false, state: current, reason: 'exhausted' };
  state.nextOffer += 1;
  return { ok: true, state, draws: picked };
}

function recordNames(state: DeckState, rec: DrawRecord, slots: readonly number[]): void {
  if (!rec.names || !slots.length || rec.namesRecorded) return;
  const key = comboKey(slots, rec.names);
  if (rec.resetNames && !state.namesReset.includes(rec.card)) {
    state.namesReset.push(rec.card);
    state.namesUsed[rec.card] = [];
  }
  state.namesUsed[rec.card] = [...(state.namesUsed[rec.card] ?? []), key];
}

/**
 * The role holder picked one of the offered cards (or a single draw is shown): it becomes SHOWN
 * (never repeated this playthrough); the other options of the same offer go back to the pool.
 */
export function pickDraw(snap: ContentSnapshot, current: DeckState, drawId: string): DeckState | null {
  const rec = current.draws[drawId];
  if (!rec || rec.status !== 'offered') return null;
  const state = clone(current);
  const target: DrawRecord = { ...state.draws[drawId]!, status: 'shown' };
  state.draws[drawId] = target;
  // The other options go back to the pool; their records are dropped so the saved state stays bounded.
  for (const d of Object.values(state.draws)) if (d.offer === target.offer && d.status === 'offered') delete state.draws[d.drawId];
  if (!state.shown.includes(target.card)) state.shown.push(target.card);
  recordNames(state, target, cardIndex(snap).get(target.card)?.slots ?? []);
  return state;
}

/**
 * A single offered draw becomes SHOWN on its own (CAH white cards played on the black card), WITHOUT
 * releasing any other draw. Its name combination is recorded once (a fill-at-reveal card accepted on a
 * display already recorded it).
 */
export function showDraw(snap: ContentSnapshot, current: DeckState, drawId: string): DeckState | null {
  const rec = current.draws[drawId];
  if (!rec) return null;
  if (rec.status === 'shown') return current;
  const state = clone(current);
  const target: DrawRecord = { ...rec, status: 'shown' };
  state.draws[drawId] = target;
  if (!state.shown.includes(target.card)) state.shown.push(target.card);
  recordNames(state, target, cardIndex(snap).get(target.card)?.slots ?? []);
  return state;
}

/** Drops a draw (e.g. a hand card discarded by a swap) and never draws its card again this playthrough. */
export function discardDraw(current: DeckState, drawId: string): DeckState {
  const rec = current.draws[drawId];
  if (!rec) return current;
  const state = clone(current);
  delete state.draws[drawId];
  if (!state.excluded.includes(rec.card)) state.excluded.push(rec.card);
  return state;
}

/** Returns an offered card to the pool without showing it (e.g. a hand card discarded unseen). */
export function releaseDraw(current: DeckState, drawId: string): DeckState | null {
  const rec = current.draws[drawId];
  if (!rec || rec.status !== 'offered') return null;
  const state = clone(current);
  delete state.draws[drawId]; // back in the pool; the record is dropped (bounded saved state)
  return state;
}

/** Never draw this card again this playthrough (Wavelength: the displayed opener). */
export function excludeCard(current: DeckState, card: string): DeckState {
  if (current.excluded.includes(card)) return current;
  const state = clone(current);
  state.excluded.push(card);
  return state;
}

/**
 * CAH (approved decision 5): before white card(s) are ACCEPTED on a black card, the complete display
 * (black + every submitted white card — Pick 2 included) is validated. Visible names (the black
 * card's, white cards filled when dealt) are never changed; white cards "filled at reveal" get their
 * names now, chosen jointly so the whole display is valid. If no valid combination exists the
 * submission must be rejected (the player picks other cards). Nothing changes on rejection.
 */
export function acceptCombination(
  snap: ContentSnapshot,
  current: DeckState,
  visibleDrawIds: readonly string[],
  submitted: string | readonly string[],
  rng: Rng,
  /**
   * Parts of the display that are NOT deck cards (live-written text: a custom black card, written white
   * answers) with their own pseudo ids. names = already shown (fixed) or null (assigned now, jointly).
   * They take part in the whole-display checks (exactly-two-people pair rule); no card rule applies.
   */
  extra: readonly DisplayPart[] = [],
): { ok: true; state: DeckState; record: DrawRecord | null; records: DrawRecord[]; extraNames: NameAssignment[] } | { ok: false } {
  const submittedIds = typeof submitted === 'string' ? [submitted] : [...submitted];
  if ((!submittedIds.length && !extra.length) || new Set(submittedIds).size !== submittedIds.length) return { ok: false };
  const cards = cardIndex(snap);
  const all = [...visibleDrawIds, ...submittedIds].map((id) => current.draws[id]);
  if (all.some((d) => !d || !cards.has(d.card))) return { ok: false };
  const deckParts: DisplayPart[] = all.map((d) => ({ card: d!.card, slots: cards.get(d!.card)!.slots, names: d!.names }));
  if (deckParts.slice(0, visibleDrawIds.length).some((p) => p.names === null)) return { ok: false }; // visible cards are already filled
  const parts: DisplayPart[] = [...deckParts, ...extra.map((p) => ({ card: p.card, slots: p.slots, names: p.names }))];
  const state = clone(current);
  const freeIdx = parts.map((p, i) => (p.names === null && p.slots.length ? i : p.names === null ? -2 : -1)).filter((i) => i >= 0);
  // a part without slots needs no names
  for (const p of parts) if (p.names === null && !p.slots.length) p.names = {};
  const extraNames: NameAssignment[] = extra.map((p) => p.names ?? {});
  if (freeIdx.length) {
    const used = Object.fromEntries(freeIdx.map((i) => [parts[i]!.card, usedCombos(snap, state, parts[i]!.card)]));
    const chosen = chooseJointAssignment(snap.restrictions, playerIds(snap), parts, used, rng);
    if (!chosen) return { ok: false };
    freeIdx.forEach((partIndex, k) => {
      if (partIndex >= all.length) {
        extraNames[partIndex - all.length] = chosen.names[k]!;
        return;
      }
      const rec: DrawRecord = { ...state.draws[all[partIndex]!.drawId]! };
      state.draws[rec.drawId] = rec;
      const card = cards.get(rec.card)!;
      rec.names = chosen.names[k]!;
      if (chosen.reset[k]) rec.resetNames = true;
      const { display, secrets } = projectCard(card, rec.drawId, rec.role, rec.names, playersMap(snap));
      rec.display = display;
      rec.secrets = secrets;
      recordNames(state, rec, card.slots);
      rec.namesRecorded = true;
    });
  } else if (!displayValid(snap.restrictions, parts.map((p) => ({ card: p.card, slots: p.slots, names: p.names ?? {} })))) {
    return { ok: false };
  }
  const records = submittedIds.map((id) => state.draws[id]!);
  return { ok: true, state, record: records[0] ?? null, records, extraNames };
}

/** Sounds Fishy: the PICKED question is seen by everyone playing (strict, persisted, never reshuffled). */
export function markSeen(current: DeckState, drawId: string, players: readonly string[]): DeckState | null {
  const rec = current.draws[drawId];
  if (!rec || rec.status !== 'shown') return null;
  const state = clone(current);
  state.seenAdded.push({ card: rec.card, players: [...new Set(players)] });
  return state;
}

/** Enough About You: asked about this subject (strict, persisted, never reshuffled). */
export function markAsked(current: DeckState, drawId: string, subject: string): DeckState | null {
  const rec = current.draws[drawId];
  if (!rec || rec.status !== 'shown') return null;
  const state = clone(current);
  state.askedAdded.push({ card: rec.card, subject });
  return state;
}

/** Cards of these types that could be drawn at all (strict + restriction rules; soft history ignored). */
export function countDrawable(snap: ContentSnapshot, req: Omit<DrawRequest, 'count'>, state: DeckState = newDeckState()): number {
  const players = playerIds(snap);
  return strictCandidates(snap, state, { ...req, count: 0 }).filter(
    (c) => !c.slots.length || validAssignments(snap.restrictions, players, [{ card: c.id, slots: c.slots, names: null }], req.fixedNames).length > 0,
  ).length;
}

/**
 * Wavelength setup eligibility (approved 2026-12-08, dynamic — no hardcoded language rule, no
 * fallback): at least one eligible warm-up, and after removing the opener, enough eligible regular
 * spectrums (spectrums + the other warm-ups, original IDs) for the configured option count.
 * The result code is generic: it never says that a restriction caused it.
 */
export function checkWavelengthSetup(snap: ContentSnapshot, optionCount: number): { ok: true } | { ok: false; code: 'notEnoughContent' } {
  const warmups = countDrawable(snap, { cardTypes: ['warmup'] });
  const regular = countDrawable(snap, { cardTypes: ['spectrum', 'warmup'] });
  if (warmups < 1 || regular - 1 < optionCount) return { ok: false, code: 'notEnoughContent' };
  return { ok: true };
}

/** Wavelength regular draws after the opener: spectrums + unused warm-ups under their own IDs. */
export const WAVELENGTH_REGULAR_TYPES = ['spectrum', 'warmup'] as const;
