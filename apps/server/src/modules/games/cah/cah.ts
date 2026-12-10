import type { Language, RejectionCode } from '@board-batikh/shared';
import type { GameContext, GameModule, PhaseInfo, SubmissionEntry } from '../../engine';
import { nextInJoinOrder, secondsToTimer, shuffle, type Rng } from '../../engine';
import { fillTemplate, parseTemplate } from '../../content/templates';
import { acceptCombination, countDrawable, discardDraw, drawCards, newDeckState, pickDraw, releaseDraw, showDraw } from '../../selection/deck';
import type { DisplayPart } from '../../selection/names';
import type { DeckState, NameAssignment } from '../../selection/types';
import { cahWinner, customBlackIssue, detect, fillBlack, pickOf, writtenWhiteIssue, type FilledSegment } from './cah-rules';

/**
 * CARDS AGAINST HUMANITY (decisions.md §7; design.md Topics 5–8 + "Shared content selection";
 * ux-ui.md "Cards Against Humanity"; owner brief 2026-12-09).
 *
 * intro (starter taps Begin) → choosing (judge picks 1 of N private black cards — no timer — or
 * ✍️ Write your own) → [writing (judge, write timer, +30 s; Add blank / Add player / he-she)] →
 * playing (everyone but the judge picks Pick 1 / ordered Pick 2 from their private hand, or writes;
 * pick timer, +30 s, edit after submit; the complete black + white display is validated BEFORE a
 * submission is accepted) → [everyone in → shared 3…2…1 overlay] → reading (submissions shuffled on the
 * server; the judge flips each face-down card on their phone, the projector mirrors it, then picks
 * and confirms the winner — authors stay hidden until then) → result (all authors revealed, winner
 * +1, hands refill; THIS round's judge taps Next — decisions.md §7 changed 2026-12-05) → next round
 * with the round winner as judge. First to the target wins.
 */

export type CahStage = 'intro' | 'choosing' | 'writing' | 'playing' | 'reading' | 'result';
export type WriteMode = 'slot' | 'blanks';

export interface CahBlack {
  kind: 'card' | 'custom';
  drawId: string | null;
  text: string;
  pick: 1 | 2;
  language: Language | null;
  dir: 'ltr' | 'rtl';
  /** Stored Arabic translation of an English card (private Translate on phones). */
  translationAr: string | null;
  /** Live-written card: its player slots + the names chosen when shown (pair rule over the display). */
  slots?: number[];
  names?: NameAssignment;
}

/** A card in a private hand: a dealt white card (draw) or a blank card ("blank cards in the deck" mode). */
export interface HandCard {
  id: string;
  kind: 'card' | 'blank';
}

/** One answer on the black card, as everyone sees it once flipped. */
export interface PlayedPart {
  kind: 'card' | 'written';
  text: string;
  dir: 'ltr' | 'rtl';
  language: Language | null;
  translationAr: string | null;
}

export interface Play {
  author: string;
  parts: PlayedPart[];
}

/** A round a player won: the black card filled with their winning answer(s). */
export interface CahWin {
  /** Stable round identity (a round completes once). */
  id: string;
  round: number;
  black: { text: string; dir: 'ltr' | 'rtl' };
  answers: string[];
  segments: FilledSegment[];
}

export interface CahState {
  stage: CahStage;
  round: number;
  skips: number;
  players: string[];
  joinOrder: string[];
  starter: string;
  judge: string;
  target: number;
  handSize: number;
  pickTimer: number | 'noLimit';
  writeTimer: number | 'noLimit';
  optionCount: number;
  swapHand: boolean;
  swaps: number;
  writeMode: WriteMode;
  blankCards: number;
  showExample: boolean;
  deck: DeckState | null;
  offers: string[];
  black: CahBlack | null;
  hands: Record<string, HandCard[]>;
  swapsUsed: Record<string, number>;
  /** Blank cards still in the deck ("blank cards" mode) and the white pool size at the start. */
  blanksLeft: number;
  blankSeq: number;
  whitePool: number;
  whitesDealt: number;
  plays: Play[];
  flipped: number[];
  focus: number | null;
  roundWinner: string | null;
  /** Winning play index in `plays` (result stage). */
  winnerIdx: number | null;
  wins: Record<string, CahWin[]>;
  completed: number[];
  exhausted: boolean;
}

export const CAH_SETTINGS = {
  // decisions.md §7: first to 5 (3–10) · hand size 7 (3–7) · pick timer 60 s · judge writing 60 s · 4 black-card options.
  target: { kind: 'int', default: 5, min: 3, max: 10 },
  handSize: { kind: 'int', default: 7, min: 3, max: 7 },
  // Timer / option ranges: owner-review defaults (the owner's approved Herd ranges), every timer with No limit.
  pickSeconds: { kind: 'seconds', default: 60, min: 10, max: 120, allowNoLimit: true },
  writeSeconds: { kind: 'seconds', default: 60, min: 20, max: 180, allowNoLimit: true },
  options: { kind: 'int', default: 4, min: 2, max: 6 },
  // Swap hand (on/off + number of swaps) and Write your own (2 modes) — decisions.md §7; defaults from the
  // approved setup board (On · 2 swaps · Always-on slot); counts are owner-review defaults.
  swapHand: { kind: 'bool', default: true },
  swaps: { kind: 'int', default: 2, min: 1, max: 5 },
  writeMode: { kind: 'enum', default: 'slot', options: ['slot', 'blanks'] },
  blankCards: { kind: 'int', default: 5, min: 1, max: 20 },
  showExample: { kind: 'bool', default: true },
} as const;

const BLACK_TYPES = ['black'];
const WHITE_TYPES = ['white'];

// ───────────────────────────────────────────────────────────── content helpers

function blackFromDraw(deck: DeckState, drawId: string): CahBlack | null {
  const rec = deck.draws[drawId];
  if (!rec) return null;
  const text = rec.display.text ?? '';
  const pick = rec.display.pick === 2 ? 2 : rec.display.pick === 1 ? 1 : pickOf(text);
  return { kind: 'card', drawId, text, pick, language: rec.display.language, dir: rec.display.dir, translationAr: rec.display.translationAr?.text ?? null };
}

function snapPlayers(ctx: GameContext) {
  return new Map((ctx.content?.players ?? []).map((p) => [p.id, p]));
}

function fillWritten(text: string, names: NameAssignment, ctx: GameContext): string {
  const parsed = parseTemplate(text);
  if (!parsed.slots.length) return text;
  const map = snapPlayers(ctx);
  const players = Object.fromEntries(parsed.slots.map((slot) => {
    const id = names[slot];
    const p = id ? map.get(id) : undefined;
    return [slot, p ? { names: p.names, pronoun: p.pronoun } : { names: { en: 'Someone' }, pronoun: 'he' as const }];
  }));
  return fillTemplate(text, players, detect(text).language);
}

/** Random distinct players for a live-written black card's slots. */
function randomNames(slots: readonly number[], players: readonly string[], rng: Rng): NameAssignment {
  const pool = shuffle([...players], rng);
  return Object.fromEntries(slots.map((slot, i) => [slot, pool[i % pool.length]!]));
}

function resolveCustomBlack(text: string, s: CahState, ctx: GameContext): CahBlack {
  const t = text.trim();
  const parsed = parseTemplate(t);
  const names = parsed.slots.length ? randomNames(parsed.slots, s.players, ctx.rng) : {};
  const filled = parsed.slots.length ? fillWritten(t, names, ctx) : t;
  const lang = detect(t);
  return { kind: 'custom', drawId: null, text: filled, pick: pickOf(t), language: lang.language, dir: lang.dir, translationAr: null, slots: parsed.slots, names };
}

function drawOptions(s: CahState, ctx: GameContext): CahState {
  const base = { ...s, stage: 'choosing' as const, black: null, plays: [], flipped: [], focus: null, roundWinner: null, winnerIdx: null };
  if (!ctx.content || !s.deck) return { ...base, offers: [], exhausted: false };
  let deck = s.deck;
  for (const id of s.offers) deck = releaseDraw(deck, id) ?? deck;
  const r = drawCards(ctx.content, deck, { cardTypes: BLACK_TYPES, count: s.optionCount, turnPlayer: s.judge }, ctx.rng);
  if (!r.ok) return { ...base, deck: r.state, offers: [], exhausted: true };
  return { ...base, deck: r.state, offers: r.draws.map((d) => d.drawId), exhausted: false };
}

/** Deals one white card (or a blank card in "blank cards" mode) to `player`. Null when nothing is left. */
function dealOne(s: CahState, player: string, ctx: GameContext): CahState | null {
  const whitesLeft = Math.max(0, s.whitePool - s.whitesDealt);
  if (s.writeMode === 'blanks' && s.blanksLeft > 0 && ctx.rng.next() < s.blanksLeft / (s.blanksLeft + whitesLeft)) {
    const card: HandCard = { id: `b${s.blankSeq + 1}`, kind: 'blank' };
    return { ...s, blankSeq: s.blankSeq + 1, blanksLeft: s.blanksLeft - 1, hands: { ...s.hands, [player]: [...(s.hands[player] ?? []), card] } };
  }
  if (!ctx.content || !s.deck) return null;
  // one draw per card → each hand card is its own offer (playing one never releases the rest of the hand)
  const r = drawCards(ctx.content, s.deck, { cardTypes: WHITE_TYPES, count: 1, turnPlayer: player, deferNames: 'byCard' }, ctx.rng);
  if (!r.ok) {
    if (s.writeMode === 'blanks' && s.blanksLeft > 0) return dealOne({ ...s, whitePool: s.whitesDealt }, player, ctx); // only blanks remain
    return null;
  }
  const card: HandCard = { id: r.draws[0]!.drawId, kind: 'card' };
  return { ...s, deck: r.state, whitesDealt: s.whitesDealt + 1, hands: { ...s.hands, [player]: [...(s.hands[player] ?? []), card] } };
}

/** Fills hands up to the hand size (players in join order). Stops quietly when the white cards run out. */
function refill(s: CahState, who: readonly string[], ctx: GameContext): CahState {
  let next = s;
  for (const p of who) {
    while ((next.hands[p] ?? []).length < next.handSize) {
      const dealt = dealOne(next, p, ctx);
      if (!dealt) return next;
      next = dealt;
    }
  }
  return next;
}

function nonJudges(s: CahState): string[] {
  return s.players.filter((p) => p !== s.judge);
}

/** Can this player answer at all this round (a card in hand, or the always-on write slot)? */
function canPlay(s: CahState, p: string): boolean {
  return s.writeMode === 'slot' || (s.hands[p] ?? []).length > 0;
}

function freshRound(s: CahState): CahState {
  return { ...s, black: null, plays: [], flipped: [], focus: null, roundWinner: null, winnerIdx: null };
}

/** The next judge: the round winner (still playing), otherwise the next player in join order. */
function nextJudge(s: CahState): string {
  if (s.roundWinner && s.players.includes(s.roundWinner)) return s.roundWinner;
  return nextInJoinOrder(s.joinOrder, s.roundWinner ?? s.judge, s.players) ?? s.players[0] ?? s.judge;
}

function startRound(s: CahState, judge: string, round: number, ctx: GameContext): CahState {
  return drawOptions({ ...freshRound(s), judge, round, skips: 0 }, ctx);
}

// ───────────────────────────────────────────────────────────── submissions

type Entry = { card: string } | { write: string; blank?: string };

function parseEntries(payload: unknown): Entry[] | null {
  const cards = (payload as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards) || cards.length < 1 || cards.length > 2) return null;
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

/** Shape + hand checks (no content). */
function entriesIssue(s: CahState, player: string, entries: Entry[]): RejectionCode | null {
  if (!s.black || entries.length !== s.black.pick) return 'invalidPayload';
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

/** The black card as a fixed part of the display (live-written card: its chosen names). */
function blackParts(s: CahState): { visible: string[]; extra: DisplayPart[] } {
  if (!s.black) return { visible: [], extra: [] };
  if (s.black.kind === 'card' && s.black.drawId) return { visible: [s.black.drawId], extra: [] };
  return { visible: [], extra: s.black.slots?.length ? [{ card: 'custom:black', slots: s.black.slots, names: s.black.names ?? {} }] : [] };
}

/**
 * Validates (and, with `commit`, accepts) the complete display: black card + the white card(s) in order
 * (approved decision 5). Fill-at-reveal and written cards get their names jointly; visible names never
 * change. Nothing changes on refusal.
 */
function acceptPlay(s: CahState, player: string, entries: Entry[], ctx: GameContext): { ok: true; deck: DeckState; parts: PlayedPart[]; used: string[] } | { ok: false } {
  if (!ctx.content || !s.deck) {
    // engine tests without content: written answers only
    if (entries.some((e) => 'card' in e)) return { ok: false };
    const parts = entries.map((e) => ({ kind: 'written' as const, text: (e as { write: string }).write.trim(), ...detect((e as { write: string }).write), translationAr: null }));
    return { ok: true, deck: s.deck ?? newDeckState(), parts, used: entries.flatMap((e) => ('blank' in e && e.blank ? [e.blank] : [])) };
  }
  const { visible, extra } = blackParts(s);
  const deckIds = entries.flatMap((e) => ('card' in e ? [e.card] : []));
  const written = entries.flatMap((e, i) => ('write' in e ? [{ i, text: e.write.trim() }] : []));
  const writtenParts: DisplayPart[] = written.map((w) => ({ card: `custom:w${w.i}`, slots: parseTemplate(w.text).slots, names: null }));
  const r = acceptCombination(ctx.content, s.deck, visible, deckIds, ctx.rng, [...extra, ...writtenParts]);
  if (!r.ok) return { ok: false };
  const writtenNames = r.extraNames.slice(extra.length);
  let w = 0;
  const parts: PlayedPart[] = entries.map((e) => {
    if ('card' in e) {
      const rec = r.state.draws[e.card]!;
      return { kind: 'card', text: rec.display.text ?? '', dir: rec.display.dir, language: rec.display.language, translationAr: rec.display.translationAr?.text ?? null };
    }
    const text = fillWritten(e.write.trim(), writtenNames[w++] ?? {}, ctx);
    return { kind: 'written', text, ...detect(text), translationAr: null };
  });
  const used = entries.map((e) => ('card' in e ? e.card : (e.blank ?? ''))).filter(Boolean);
  return { ok: true, deck: r.state, parts, used };
}

/** Timeout / incomplete Pick 2: keep the valid selected cards (in order) and complete the rest randomly — legal combinations only. */
function completePlay(s: CahState, player: string, start: Entry[], ctx: GameContext): { deck: DeckState; parts: PlayedPart[]; used: string[] } | null {
  const pick = s.black?.pick ?? 1;
  const hand = (s.hands[player] ?? []).filter((h) => h.kind === 'card');
  const kept: Entry[] = [];
  for (const e of start.slice(0, pick)) {
    const probe = [...kept, e];
    if (!entriesIssueFor(s, player, probe, probe.length)) kept.push(e);
  }
  if (kept.length === pick) {
    const r = acceptPlay(s, player, kept, ctx);
    if (r.ok) return r;
    kept.length = 0; // the chosen combination is not playable → random legal cards
  }
  const free = hand.filter((h) => !kept.some((e) => 'card' in e && e.card === h.id));
  const need = pick - kept.length;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const choice = shuffle(free, ctx.rng).slice(0, need);
    if (choice.length < need) break;
    const r = acceptPlay(s, player, [...kept, ...choice.map((h) => ({ card: h.id }))], ctx);
    if (r.ok) return r;
  }
  return null; // no legal play left → sits this round out
}

/** Hand checks for a partial list (Pick 2 kept prefix). */
function entriesIssueFor(s: CahState, player: string, entries: Entry[], pick: number): RejectionCode | null {
  return entriesIssue({ ...s, black: s.black ? { ...s.black, pick: pick as 1 | 2 } : s.black }, player, entries);
}

function removeFromHand(s: CahState, player: string, used: readonly string[]): CahState {
  return { ...s, hands: { ...s.hands, [player]: (s.hands[player] ?? []).filter((h) => !used.includes(h.id)) } };
}

// ───────────────────────────────────────────────────────────── module

export const cahGame: GameModule<CahState> = {
  key: 'cah',
  settingsSpec: CAH_SETTINGS,

  setup(ctx) {
    const players = [...ctx.players];
    const starter = ctx.starter && players.includes(ctx.starter) ? ctx.starter : players[0]!;
    const writeMode = (ctx.settings.writeMode as WriteMode) === 'blanks' ? 'blanks' : 'slot';
    let s: CahState = {
      stage: 'intro',
      round: 0,
      skips: 0,
      players,
      joinOrder: [...ctx.joinOrder],
      starter,
      judge: starter,
      target: Number(ctx.settings.target ?? 5),
      handSize: Number(ctx.settings.handSize ?? 7),
      pickTimer: secondsToTimer(ctx.settings.pickSeconds ?? 60),
      writeTimer: secondsToTimer(ctx.settings.writeSeconds ?? 60),
      optionCount: Number(ctx.settings.options ?? 4),
      swapHand: ctx.settings.swapHand !== false,
      swaps: Number(ctx.settings.swaps ?? 2),
      writeMode,
      blankCards: Number(ctx.settings.blankCards ?? 5),
      showExample: ctx.settings.showExample !== false,
      deck: ctx.content ? newDeckState() : null,
      offers: [],
      black: null,
      hands: Object.fromEntries(players.map((p) => [p, []])),
      swapsUsed: {},
      blanksLeft: writeMode === 'blanks' ? Number(ctx.settings.blankCards ?? 5) : 0,
      blankSeq: 0,
      whitePool: ctx.content ? countDrawable(ctx.content, { cardTypes: WHITE_TYPES }) : 0,
      whitesDealt: 0,
      plays: [],
      flipped: [],
      focus: null,
      roundWinner: null,
      winnerIdx: null,
      wins: {},
      completed: [],
      exhausted: false,
    };
    // Intro: everyone's hand is dealt (decisions.md §7 Intro row: "Hand dealt").
    s = refill(s, players, ctx);
    return s;
  },

  checkSetup(ctx) {
    if (ctx.players.length < 3) return 'notAllowed'; // a judge + at least two answers
    if (ctx.content) {
      if (countDrawable(ctx.content, { cardTypes: BLACK_TYPES }) < 1) return 'contentExhausted';
      if (countDrawable(ctx.content, { cardTypes: WHITE_TYPES }) < ctx.players.length - 1 && ctx.settings.writeMode !== 'slot') return 'contentExhausted';
    }
    return null;
  },

  phase(s): PhaseInfo {
    const id = `r${s.round}.${s.skips}:${s.stage}`;
    switch (s.stage) {
      case 'intro':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.starter, roleHolder: s.starter };
      case 'choosing':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.judge };
      case 'writing':
        return { id, submitters: [s.judge], timer: s.writeTimer, addTimeAllowed: true, anonymous: false, nextBy: null, roleHolder: s.judge };
      case 'playing':
        return { id, submitters: nonJudges(s).filter((p) => canPlay(s, p)), timer: s.pickTimer, addTimeAllowed: true, anonymous: true, nextBy: null, roleHolder: s.judge };
      case 'reading':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.judge };
      case 'result':
        // decisions.md §7 (changed 2026-12-05) + design.md Topic 5: THIS round's judge taps Next.
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.judge, roleHolder: s.judge };
    }
  },

  validateSubmission(s, playerId, payload, ctx) {
    if (s.stage === 'writing') {
      if (playerId !== s.judge) return 'notYourTurn';
      return customBlackIssue((payload as { text?: unknown } | null)?.text, s.players.length) ? 'invalidPayload' : null;
    }
    if (s.stage === 'playing') {
      if (playerId === s.judge) return 'notYourTurn';
      const entries = parseEntries(payload);
      if (!entries) return 'invalidPayload';
      const issue = entriesIssue(s, playerId, entries);
      if (issue) return issue;
      if (!ctx) return null;
      return acceptPlay(s, playerId, entries, ctx).ok ? null : 'combinationNotAllowed';
    }
    return 'wrongPhase';
  },

  onPhaseEnd(s, input, ctx) {
    if (s.stage === 'writing') {
      const text = (input.entries.find((e) => e.playerId === s.judge)?.payload as { text?: string } | undefined)?.text?.trim();
      // Owner-review default (same as Herd): a write timer that runs out with nothing usable → back to the options.
      if (!text || customBlackIssue(text, s.players.length)) return { ok: true, state: { ...s, stage: 'choosing' } };
      return { ok: true, state: { ...s, stage: 'playing', black: resolveCustomBlack(text, s, ctx), offers: [] } };
    }
    if (s.stage === 'playing') {
      let next = s;
      const plays: Play[] = [];
      const byPlayer = new Map<string, SubmissionEntry>(input.entries.map((e) => [e.playerId, e]));
      for (const p of nonJudges(s)) {
        if (!next.players.includes(p)) continue;
        const entry = byPlayer.get(p);
        const entries = entry ? (parseEntries(entry.payload) ?? []) : [];
        let accepted: { deck: DeckState; parts: PlayedPart[]; used: string[] } | null = null;
        if (entry && entries.length && !entriesIssue(next, p, entries)) {
          const r = acceptPlay(next, p, entries, ctx);
          if (r.ok) accepted = r;
        }
        // timeout rule (decisions.md §7): missing / incomplete → random legal card(s) from the hand
        if (!accepted) accepted = completePlay(next, p, entries.filter((e) => 'card' in e), ctx);
        if (!accepted) continue; // nothing playable → sits this round out
        next = { ...removeFromHand(next, p, accepted.used), deck: accepted.deck };
        if (ctx.content) {
          let deck = accepted.deck;
          for (const id of accepted.used) if (deck.draws[id]) deck = showDraw(ctx.content, deck, id) ?? deck;
          next = { ...next, deck };
        }
        plays.push({ author: p, parts: accepted.parts });
      }
      if (!plays.length) return { ok: true, state: { ...next, exhausted: true } };
      // anonymous: shuffled on the server, never in arrival order (design.md Topic 5)
      return { ok: true, state: { ...next, stage: 'reading', plays: shuffle(plays, ctx.rng), flipped: [], focus: null } };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  onNext(s, ctx) {
    if (s.stage === 'intro') return { ok: true, state: startRound(s, s.judge, 1, ctx) };
    if (s.stage === 'result') return { ok: true, state: startRound(s, nextJudge(s), s.round + 1, ctx) };
    return { ok: false, code: 'wrongPhase' };
  },

  handleAction(s, playerId, action, ctx) {
    const a = (action ?? {}) as { type?: string; drawId?: unknown; index?: unknown };
    if (a.type === 'swap') {
      if (!s.swapHand || !['choosing', 'writing', 'playing'].includes(s.stage)) return { ok: false, code: 'wrongPhase' };
      if (playerId === s.judge) return { ok: false, code: 'notYourTurn' };
      if (ctx.submitted?.includes(playerId)) return { ok: false, code: 'alreadySubmitted' };
      if ((s.swapsUsed[playerId] ?? 0) >= s.swaps) return { ok: false, code: 'notAllowed' };
      let next: CahState = s;
      let deck = s.deck;
      for (const h of s.hands[playerId] ?? []) if (h.kind === 'card' && deck) deck = discardDraw(deck, h.id);
      // discarded blank cards go back into the deck
      const blanks = (s.hands[playerId] ?? []).filter((h) => h.kind === 'blank').length;
      next = { ...next, deck, blanksLeft: next.blanksLeft + blanks, hands: { ...next.hands, [playerId]: [] }, swapsUsed: { ...next.swapsUsed, [playerId]: (next.swapsUsed[playerId] ?? 0) + 1 } };
      return { ok: true, state: refill(next, [playerId], ctx) };
    }
    if (s.stage === 'choosing') {
      if (playerId !== s.judge) return { ok: false, code: 'notYourTurn' };
      if (a.type === 'write') return { ok: true, state: { ...s, stage: 'writing' } };
      if (a.type === 'pick' && typeof a.drawId === 'string' && s.offers.includes(a.drawId) && s.deck && ctx.content) {
        const deck = pickDraw(ctx.content, s.deck, a.drawId);
        if (!deck) return { ok: false, code: 'stalePhase' };
        const black = blackFromDraw(deck, a.drawId);
        if (!black) return { ok: false, code: 'stalePhase' };
        return { ok: true, state: { ...s, stage: 'playing', deck, offers: [], black } };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    if (s.stage === 'writing') {
      if (playerId !== s.judge) return { ok: false, code: 'notYourTurn' };
      if (a.type === 'backToOptions') return { ok: true, state: { ...s, stage: 'choosing' } };
      return { ok: false, code: 'invalidPayload' };
    }
    if (s.stage === 'reading') {
      if (playerId !== s.judge) return { ok: false, code: 'notYourTurn' };
      const index = typeof a.index === 'number' && Number.isInteger(a.index) ? a.index : -1;
      if (index < 0 || index >= s.plays.length) return { ok: false, code: 'invalidPayload' };
      if (a.type === 'flip') {
        const flipped = s.flipped.includes(index) ? s.flipped : [...s.flipped, index];
        return { ok: true, state: { ...s, flipped, focus: index } };
      }
      if (a.type === 'winner') {
        if (s.flipped.length < s.plays.length) return { ok: false, code: 'wrongPhase' }; // flip every card first
        const play = s.plays[index]!;
        const author = play.author;
        const black = s.black!;
        const answers = play.parts.map((p) => p.text);
        const wins = { ...s.wins };
        if (!s.completed.includes(s.round) && !(wins[author] ?? []).some((w) => w.round === s.round)) {
          wins[author] = [...(wins[author] ?? []), { id: `r${s.round}`, round: s.round, black: { text: black.text, dir: black.dir }, answers, segments: fillBlack(black.text, answers) }];
        }
        let next: CahState = { ...s, stage: 'result', roundWinner: author, winnerIdx: index, focus: index, wins, completed: [...new Set([...s.completed, s.round])] };
        // hands refill after the round (decisions.md §7 round result: "hands refill")
        next = refill(next, nonJudges(next), ctx);
        return { ok: true, state: next, awards: s.completed.includes(s.round) ? {} : { [author]: 1 } };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    const isJudge = s.judge === playerId;
    if (mode === 'timeoutRules' && !isJudge) return s; // stays in; the timeout rules play for them
    let next: CahState = s;
    if (mode !== 'timeoutRules') {
      // their private hand goes back to the pool (never shown to anyone)
      let deck = s.deck;
      for (const h of s.hands[playerId] ?? []) if (h.kind === 'card' && deck) deck = releaseDraw(deck, h.id) ?? deck;
      const hands = { ...s.hands };
      delete hands[playerId];
      next = { ...next, deck, hands, players: s.players.filter((p) => p !== playerId) };
      // Owner-review default: a removed player's anonymous card leaves the reading.
      if (s.stage === 'reading' && s.plays.some((p) => p.author === playerId)) {
        const idx = s.plays.findIndex((p) => p.author === playerId);
        const plays = s.plays.filter((_, i) => i !== idx);
        const flipped = s.flipped.filter((i) => i !== idx).map((i) => (i > idx ? i - 1 : i));
        const focus = s.focus === null || s.focus === idx ? null : s.focus > idx ? s.focus - 1 : s.focus;
        next = { ...next, plays, flipped, focus };
      }
    }
    if (!next.players.length) return next;
    if (isJudge) {
      // key role passes to the next player in join order (design.md Topic 1)
      const judge = nextInJoinOrder(s.joinOrder, playerId, next.players.filter((p) => p !== playerId)) ?? next.players[0]!;
      if (s.stage === 'result') return { ...next, judge }; // the round is complete: the new judge taps Next
      if (s.stage === 'intro') return { ...next, judge, starter: next.players.includes(s.starter) ? s.starter : judge };
      // Owner-review default: an unfinished round loses its judge → the round is thrown away and the
      // new judge gets fresh black-card options (played cards were already shown; hands refill).
      const refilled = refill({ ...next, judge }, next.players.filter((p) => p !== judge), ctx);
      return drawOptions({ ...freshRound(refilled), judge, skips: s.skips + 1, round: Math.max(1, s.round) }, ctx);
    }
    if (s.stage === 'intro' && s.starter === playerId) return { ...next, starter: next.players[0]! };
    return next;
  },

  skipRound(s, ctx) {
    // ⚙️ Skip round (approved rule): the UNFINISHED round is thrown away — nobody scores — and the SAME
    // judge gets fresh black-card options. Cards already played are discarded and hands refill.
    // A completed round (result) is never replayed: Skip starts the next round with the next judge.
    if (s.stage === 'result') return startRound(s, nextJudge(s), s.round + 1, ctx);
    // (cards already played were removed from the hands and shown — they are never dealt again)
    const refilled = s.stage === 'reading' ? refill(s, nonJudges(s), ctx) : s;
    return drawOptions({ ...freshRound(refilled), skips: s.skips + 1, round: Math.max(1, s.round) }, ctx);
  },

  contentExhausted: (s) => s.exhausted,
  deck: (s) => s.deck,
  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],
  checkWinner(s, scores) {
    const w = cahWinner(scores, s.target, s.players);
    return w ? { kind: 'winners', winners: [w] } : { kind: 'none' };
  },

  projectorView(s, scores) {
    const showBlack = ['playing', 'reading', 'result'].includes(s.stage) && s.black;
    return {
      cah: true,
      stage: s.stage,
      round: s.round,
      judge: s.judge,
      starter: s.starter,
      players: s.players,
      settings: { target: s.target, handSize: s.handSize, showExample: s.showExample, writeMode: s.writeMode, swapHand: s.swapHand, swaps: s.swaps, options: s.optionCount },
      black: showBlack ? { text: s.black!.text, pick: s.black!.pick, dir: s.black!.dir, language: s.black!.language } : null,
      // reading: face-down until the judge flips them — never the authors (no order, no ownership)
      plays:
        s.stage === 'reading'
          ? s.plays.map((p, i) => (s.flipped.includes(i) ? { flipped: true, parts: p.parts.map((x) => ({ text: x.text, dir: x.dir })) } : { flipped: false }))
          : s.stage === 'result'
            ? s.plays.map((p, i) => ({ flipped: true, parts: p.parts.map((x) => ({ text: x.text, dir: x.dir })), author: p.author, winner: i === s.winnerIdx }))
            : [],
      focus: s.stage === 'reading' || s.stage === 'result' ? s.focus : null,
      roundWinner: s.stage === 'result' ? s.roundWinner : null,
      nextJudge: s.stage === 'result' ? nextJudge(s) : null,
      scores: s.stage === 'result' ? scores : null,
      finalScores: scores,
      // public once won: the black cards each player won, filled with their answers (winner screens)
      wins: s.wins,
      exhausted: s.exhausted,
    };
  },

  playerView(s, me) {
    const isJudge = s.judge === me;
    const deck = s.deck;
    const card = (id: string) => {
      const rec = deck?.draws[id];
      return rec ? { id, kind: 'card' as const, text: rec.display.text ?? '', dir: rec.display.dir, language: rec.display.language, namesPending: !!rec.display.namesPending, translationAr: rec.display.translationAr?.text ?? null } : null;
    };
    const myPlay = s.plays.find((p) => p.author === me) ?? null;
    return {
      cah: true,
      stage: s.stage,
      round: s.round,
      judge: s.judge,
      isJudge,
      isStarter: s.starter === me,
      players: s.players,
      settings: { target: s.target, handSize: s.handSize, showExample: s.showExample, writeMode: s.writeMode, swapHand: s.swapHand, swaps: s.swaps, options: s.optionCount },
      black: ['playing', 'reading', 'result'].includes(s.stage) && s.black ? { text: s.black.text, pick: s.black.pick, dir: s.black.dir, language: s.black.language, translationAr: s.black.translationAr } : null,
      // judge-only, choosing: the private black-card options
      options:
        isJudge && s.stage === 'choosing' && deck
          ? s.offers.map((id) => deck.draws[id]).filter(Boolean).map((r) => ({ drawId: r!.drawId, text: r!.display.text ?? '', pick: r!.display.pick === 2 ? 2 : 1, dir: r!.display.dir, language: r!.display.language, translationAr: r!.display.translationAr?.text ?? null }))
          : [],
      // this player's OWN private hand (never anyone else's)
      hand: (s.hands[me] ?? []).map((h) => (h.kind === 'blank' ? { id: h.id, kind: 'blank' as const } : card(h.id))).filter(Boolean),
      swapsLeft: s.swapHand ? Math.max(0, s.swaps - (s.swapsUsed[me] ?? 0)) : 0,
      // reading: the judge flips; everyone else only sees how many are flipped (+ their own card)
      plays:
        s.stage === 'reading' && isJudge
          ? s.plays.map((p, i) => (s.flipped.includes(i) ? { flipped: true, parts: p.parts.map((x) => ({ text: x.text, dir: x.dir, translationAr: x.translationAr })) } : { flipped: false }))
          : s.stage === 'result'
            ? s.plays.map((p, i) => ({ flipped: true, parts: p.parts.map((x) => ({ text: x.text, dir: x.dir })), author: p.author, winner: i === s.winnerIdx }))
            : [],
      flippedCount: s.stage === 'reading' ? s.flipped.length : 0,
      playCount: s.stage === 'reading' ? s.plays.length : 0,
      focus: isJudge && s.stage === 'reading' ? s.focus : null,
      myPlay: myPlay ? myPlay.parts.map((x) => ({ text: x.text, dir: x.dir })) : null,
      roundWinner: s.stage === 'result' ? s.roundWinner : null,
      nextJudge: s.stage === 'result' ? nextJudge(s) : null,
      myWins: s.wins[me] ?? [],
      exhausted: s.exhausted,
    };
  },
};
