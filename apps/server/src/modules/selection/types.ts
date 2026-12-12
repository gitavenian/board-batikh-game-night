import type { FillTiming, GameKey, Language, Pronoun, Tone } from '@board-batikh/shared';

/**
 * Shared content selection — SERVER-ONLY types (decisions.md §3 + "Shared content selection",
 * design.md "Shared content selection"). Nothing in this file is ever sent to a device as-is:
 * devices only receive `DisplayCard` projections built by projection.ts.
 */

/** A player as the selection needs them (names per language + he/she). */
export interface SnapshotPlayer {
  id: string;
  names: { en: string; ar?: string | null; hy?: string | null };
  pronoun: Pronoun;
}

/** Content fields of a card (original language). */
export interface CardFields {
  text?: string | null;
  safetyQuips?: string[] | null;
  answer?: string | null;
  leftEnd?: string | null;
  rightEnd?: string | null;
  clue?: string | null;
  targetPercent?: number | null;
  /** Photo _id (meme photos) — served over HTTP later; never the bytes. */
  photo?: string | null;
  pick?: number | null;
}

/** Usable saved Arabic translation (status auto or edited, complete, valid templates). */
export interface ArabicFields {
  text?: string;
  safetyQuips?: string[];
  answer?: string;
  leftEnd?: string;
  rightEnd?: string;
  clue?: string;
}

/** An eligible card inside a snapshot. `id` is the MongoDB _id; `cardId` the game card ID. */
export interface SnapshotCard {
  id: string;
  cardId: string;
  game: GameKey;
  cardType: string;
  /** Pack language; null for language-less packs (meme photos). */
  language: Language | null;
  tone: Tone | null;
  fields: CardFields;
  fillTiming: FillTiming | null;
  translationAr: ArabicFields | null;
  /** Template slots used by the card's displayed fields ({player} = 1, {player2} = 2…). */
  slots: number[];
  /** The card's pack style (General / Personal …), when known. Server-only. */
  packStyle?: string | null;
}

/** Restrictions compiled for fast checks. Server-only; never logged or sent anywhere. */
export interface CompiledRestrictions {
  /** card id → players never named on that card. */
  notNamed: Record<string, string[]>;
  /** card id → players on whose turn the card is never offered. */
  notOnTurnOf: Record<string, string[]>;
  /** card id → topics. */
  cardTopics: Record<string, string[]>;
  /** topic → players never named on / never offered on their turn for cards with that topic. */
  topicPlayers: Record<string, string[]>;
  /** card id → the only players who may receive it (private suggestions, e.g. EAY help). */
  onlyRecipients: Record<string, string[]>;
  /** Unordered pairs never shown together on a display naming exactly two people ("a|b", a < b). */
  pairs: string[];
}

export const EMPTY_RESTRICTIONS: CompiledRestrictions = { notNamed: {}, notOnTurnOf: {}, cardTopics: {}, topicPlayers: {}, onlyRecipients: {}, pairs: [] };

/**
 * Everything a game needs to draw content synchronously (game modules stay pure).
 * Built once per playthrough by ContentSnapshotService; rebuilt from the database after a crash —
 * the deck state (inside the saved game state) keeps every assigned name and selected card.
 */
export interface ContentSnapshot {
  game: GameKey;
  playthroughId: string;
  /** Players in this game (join order). Names are filled only from these. */
  players: SnapshotPlayer[];
  /** Eligible cards: selected + enabled packs, enabled cards, approved tone filters applied. */
  cards: SnapshotCard[];
  restrictions: CompiledRestrictions;
  /** Cards shown in the previous N playthroughs of this game (soft: avoided where possible). */
  recentShown: string[];
  /** Cards shown in earlier playthroughs of this game TONIGHT (strict where a game asks for it — EAY). */
  shownTonight: string[];
  /** card id → used name combinations (slot-ordered player ids joined by ","). */
  nameHistory: Record<string, string[]>;
  /** Sounds Fishy Seen (strict): player → card ids. */
  seenBy: Record<string, string[]>;
  /** Enough About You Asked (strict): subject → card ids. */
  askedAbout: Record<string, string[]>;
  /** Cards referenced by a saved deck but no longer drawable (crash recovery lookups only — never drawn). */
  pinned?: SnapshotCard[];
}

/** Slot → player id. */
export type NameAssignment = Record<number, string>;

/** What a device may see of a card. Built only by projection.ts (whitelist). */
export interface DisplayCard {
  /** Opaque per-draw reference — never the card ID. */
  drawId: string;
  kind: string;
  language: Language | null;
  dir: 'ltr' | 'rtl';
  text?: string;
  pick?: number;
  leftEnd?: string;
  rightEnd?: string;
  /** Wavelength opening warm-up only (public on the projector). */
  clue?: string;
  photo?: string;
  /** Names not filled yet (hand cards "fill at reveal"): the text keeps neutral chips. */
  namesPending?: boolean;
  translationAr?: { text?: string; leftEnd?: string; rightEnd?: string; clue?: string; dir: 'rtl' };
}

/** Server-only secrets of a draw — the game module decides who may see each one. */
export interface DrawSecrets {
  answer?: string;
  answerAr?: string;
  targetPercent?: number;
  safetyQuips?: string[];
  safetyQuipsAr?: string[];
}

export type DrawRole = 'default' | 'warmup' | 'regular';

export interface DrawRecord {
  drawId: string;
  card: string;
  cardType: string;
  role: DrawRole;
  /** null = names not assigned yet (fill at reveal). */
  names: NameAssignment | null;
  /** Released options are removed from the deck state entirely (bounded saved state). */
  status: 'offered' | 'shown';
  /** Offer group: picking one draw releases the others. */
  offer: number;
  /** Every valid name combination of this card had been used: its name history restarts when shown. */
  resetNames?: boolean;
  /** The name combination was already added to this playthrough's history (fill-at-reveal cards accepted on a display). */
  namesRecorded?: boolean;
  display: DisplayCard;
  secrets: DrawSecrets;
}

/**
 * Serializable deck state — stored INSIDE the game state, so the LiveState save after every action
 * persists it and crash recovery never changes assigned names or selected cards.
 */
export interface DeckState {
  nextDraw: number;
  nextOffer: number;
  draws: Record<string, DrawRecord>;
  /** Cards shown this playthrough (never repeated in it). */
  shown: string[];
  /** Cards never drawn again this playthrough (e.g. the Wavelength opener). */
  excluded: string[];
  /** After the soft pool was exhausted: recent-playthrough avoidance is lifted (strict rules stay). */
  recentLifted: boolean;
  poolResets: number;
  /** Per-card name combinations used this playthrough, and cards whose history was reset. */
  namesUsed: Record<string, string[]>;
  namesReset: string[];
  /** Strict history added this playthrough (persisted idempotently). */
  seenAdded: { card: string; players: string[] }[];
  askedAdded: { card: string; subject: string }[];
}

export interface DrawRequest {
  /** Card types to draw from, e.g. ['black'] or Wavelength regular ['spectrum', 'warmup']. */
  cardTypes: string[];
  count: number;
  role?: DrawRole;
  /** Whose turn it is — only explicit turn restrictions apply to them. */
  turnPlayer?: string | null;
  /** The card's subject even when the text has no {player} (EAY) — treated like a named person. */
  subject?: string | null;
  /** Private recipient of a personal suggestion (EAY help) — topic rule + recipient allowlist. */
  recipient?: string | null;
  /** Slots already decided by the game (EAY: {player} = the subject). */
  fixedNames?: NameAssignment;
  /** Strict Seen: none of these players may have seen the card (Fishy Guesser / tied players). */
  unseenBy?: string[];
  /** Strict Asked: never asked about this subject (EAY). */
  unaskedAbout?: string;
  /** Strict: not shown in an earlier playthrough tonight (EAY same-night rule). */
  notShownTonight?: boolean;
  /**
   * Hand cards "fill at reveal": names assigned only when the combination is validated.
   * 'byCard' = each card's own fill timing decides (CAH white cards: /admin "At reveal" → deferred,
   * otherwise filled when dealt — design.md "Hand cards … when the name is filled").
   */
  deferNames?: boolean | 'byCard';
}

export type DrawResult =
  | { ok: true; state: DeckState; draws: DrawRecord[] }
  /** No eligible card at all, even after lifting soft history → the engine pauses for the laptop host. */
  | { ok: false; state: DeckState; reason: 'exhausted' };
