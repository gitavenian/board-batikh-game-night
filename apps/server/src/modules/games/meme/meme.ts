import type { Language } from '@board-batikh/shared';
import type { GameContext, GameModule, PhaseInfo, SubmissionEntry } from '../../engine';
import { secondsToTimer, shuffle, type Rng } from '../../engine';
import { parseTemplate } from '../../content/templates';
import { acceptCombination, countDrawable, drawCards, newDeckState, pickDraw, releaseDraw, showDraw } from '../../selection/deck';
import type { DisplayPart } from '../../selection/names';
import type { ContentSnapshot, DeckState } from '../../selection/types';
import { cahWinner, detect } from '../cah/cah-rules';
import { checkpointDue, scoreboardSettings, scoreCheckAction, standings } from '../shared/score-check';
import { MIN_PLAYERS, memeTargetFor, scoreboardEveryFor } from '../shared/adaptive';
import { playIdOf, resolvePlay, withPlayIds } from '../judge/plays';
import {
  canPlay,
  entriesIssue,
  fillWritten,
  nextJudge,
  nonJudges,
  parseEntries,
  refill,
  releaseHand,
  removeFromHand,
  shuffledHandCards,
  swapHand,
  type Entry,
  type HandState,
  type WriteMode,
} from '../judge/hand';

/**
 * WHAT DO YOU MEME (decisions.md §11 — "same engine as Cards Against Humanity, with a photo instead of a
 * black card"; design.md Topic 10 temporary uploads; ux-ui.md "What Do You Meme"; owner brief 2026-12-10).
 *
 * intro (starter taps Begin; caption hands dealt) → choosing (judge: N private random photos — no timer —
 * or 📸 Upload) → [uploading (judge, upload timer, +30 s; the photo arrives over HTTP, is previewed on the
 * judge's phone and confirmed)] → playing (everyone but the judge plays ONE caption from their private
 * hand or writes one; pick timer, +30 s, edit after submit; the caption display is validated before it
 * is accepted) → [everyone in → shared 3…2…1 overlay] → reading (captions shuffled on the server; the
 * judge flips each one on their phone, the projector previews it on the photo; authors hidden) → result
 * (authors revealed, winner +1, hands refill; THIS round's judge taps Next) → scoreboard (leaderboard.exe;
 * this round's judge taps Next) → next round with the round winner as judge. First to the target wins.
 *
 * Photos: the photo is shown on the projector (whole round) and on the judge's phone only while choosing /
 * previewing. Players' phones never get it. Judge uploads live ONLY in server memory (TempPhotoStore) until the game is left (owner 2026-12-10) —
 * the current round — the state keeps just an opaque reference, never bytes; nothing is saved.
 */

export type MemeStage = 'intro' | 'choosing' | 'uploading' | 'playing' | 'reading' | 'result' | 'scoreboard';

/** The round's photo: a library photo card (Photo _id) or a temporary judge upload (in-memory reference). */
export type MemePhoto = { kind: 'card'; drawId: string; photo: string } | { kind: 'temp'; temp: string };

export interface MemeCaption {
  kind: 'card' | 'written';
  text: string;
  dir: 'ltr' | 'rtl';
  language: Language | null;
  translationAr: string | null;
}

export interface MemePlay {
  /** Random opaque id (games/judge/plays.ts) — the judge names the winner by it, never by position. */
  id?: string;
  author: string;
  caption: MemeCaption;
}

/**
 * A round a player won. Library photos: their permanent Photo id. Uploads (owner 2026-12-10): the in-memory
 * reference — the bytes stay in server memory until the game is left (Back to menu); never persisted.
 */
export interface MemeWin {
  id: string;
  round: number;
  caption: { text: string; dir: 'ltr' | 'rtl' };
  /** Photo _id of a library photo; null for an upload. */
  photo: string | null;
  /** In-memory upload reference (lost after a server restart → the recap shows a placeholder). */
  temp?: string | null;
  uploaded: boolean;
}

export interface MemeState extends HandState {
  stage: MemeStage;
  /** Intro example photo (MEME-UI-01): a General (never Personal) photo id, preferably one already shown before; never drawn or recorded. */
  examplePhoto?: string | null;
  /** Periodic scoreboard ('1'…'5' completed rounds | 'never') + its time; Score Check overlay (owner 2026-12-13). */
  scoreEvery?: string;
  scoreMs?: number;
  scoreCheck?: boolean;
  round: number;
  skips: number;
  starter: string;
  target: number;
  pickTimer: number | 'noLimit';
  uploadTimer: number | 'noLimit';
  optionCount: number;
  showExample: boolean;
  /** Judge-only photo options (draw ids). */
  offers: string[];
  photo: MemePhoto | null;
  /** A processed upload waiting for the judge's confirmation (temporary reference). */
  pendingUpload: string | null;
  /** After a server restart the round's temporary upload is gone (approved crash exception). */
  photoLost: boolean;
  /** Every confirmed upload of this game (owner 2026-12-10: kept in memory until the game is left). */
  uploads?: string[];
  plays: MemePlay[];
  flipped: number[];
  focus: number | null;
  winnerIdx: number | null;
  wins: Record<string, MemeWin[]>;
  completed: number[];
  exhausted: boolean;
  /** owner 2026-12-15: this result decides the game — it stays up until the judge taps Next, then the winner screen. */
  final?: boolean;
  /** Set by that Next: the game is over (the winner check fires). */
  over?: boolean;
}

export const MEME_SETTINGS = {
  // decisions.md §11: first to 4 (adjustable) · hand 7 (3–7) · pick 60 s · upload 60 s · 4 photo options.
  // Ranges not written for Meme are inherited from CAH (owner-review defaults, flagged in decisions.md).
  target: { kind: 'int', default: 4, min: 3, max: 10 },
  handSize: { kind: 'int', default: 7, min: 3, max: 7 },
  pickSeconds: { kind: 'seconds', default: 60, min: 10, max: 120, allowNoLimit: true, label: 'Pick timer', step: 10 },
  uploadSeconds: { kind: 'seconds', default: 60, min: 20, max: 180, allowNoLimit: true, label: 'Upload timer', step: 10 },
  options: { kind: 'int', default: 4, min: 2, max: 6 },
  // "Same free setting as CAH" (§11): swap hand on/off + swaps; write-your-own caption mode.
  swapHand: { kind: 'bool', default: true },
  swaps: { kind: 'int', default: 2, min: 1, max: 5 },
  writeMode: { kind: 'enum', default: 'slot', options: ['slot', 'blanks'] },
  blankCards: { kind: 'int', default: 5, min: 1, max: 20 },
  showExample: { kind: 'bool', default: true },
  // Score Check + periodic scoreboard (owner 2026-12-13): working default every 4 completed rounds
  ...scoreboardSettings('4', false),
} as const;

const CAPTION_TYPES = ['caption'];
const PHOTO_TYPES = ['photo'];

/**
 * MEME-UI-01: the intro example uses a real General photo — never a Personal pack photo; preferably one already shown
 * in an earlier game (no future surprise is spoiled). It is only displayed: not drawn, not marked shown, no history.
 */
function pickExamplePhoto(ctx: { content?: ContentSnapshot | null; rng: Rng }): string | null {
  const pool = (ctx.content?.cards ?? []).filter((c) => PHOTO_TYPES.includes(c.cardType) && c.fields.photo && !/personal/i.test(c.packStyle ?? ''));
  if (!pool.length) return null;
  const seen = new Set([...(ctx.content?.recentShown ?? []), ...(ctx.content?.shownTonight ?? [])]);
  const shown = pool.filter((c) => seen.has(c.id));
  const from = shown.length ? shown : pool;
  return from[Math.floor(ctx.rng.next() * from.length)]!.fields.photo ?? null;
}

/** Opaque temporary-upload references look like this (TempPhotoStore ids). */
export const TEMP_REF = /^[A-Za-z0-9_-]{16,64}$/;

// ───────────────────────────────────────────────────────────── rounds

function freshRound(s: MemeState): MemeState {
  return { ...s, photo: null, pendingUpload: null, photoLost: false, plays: [], flipped: [], focus: null, roundWinner: null, winnerIdx: null };
}

/** Private photo options for the judge: N random eligible photos, fewer when fewer are available (upload always works). */
function drawOptions(s: MemeState, ctx: GameContext): MemeState {
  const base: MemeState = { ...freshRound(s), stage: 'choosing' };
  if (!ctx.content || !s.deck) return { ...base, offers: [] };
  let deck = s.deck;
  for (const id of s.offers) deck = releaseDraw(deck, id) ?? deck;
  // approved shared-selection decision 4: offer fewer eligible choices where the game allows it
  for (let n = s.optionCount; n >= 1; n -= 1) {
    const r = drawCards(ctx.content, deck, { cardTypes: PHOTO_TYPES, count: n, turnPlayer: s.judge }, ctx.rng);
    if (r.ok) return { ...base, deck: r.state, offers: r.draws.map((d) => d.drawId) };
  }
  return { ...base, deck, offers: [] };
}

function startRound(s: MemeState, judge: string, round: number, ctx: GameContext): MemeState {
  return drawOptions({ ...s, judge, round, skips: 0 }, ctx);
}

/** An unfinished round is thrown away (nobody scores); the same judge gets fresh photo options. */
function restartRound(s: MemeState, ctx: GameContext): MemeState {
  // played captions were removed from the hands and shown — they are never dealt again; hands refill
  const refilled = s.stage === 'reading' ? refill(s, nonJudges(s), ctx, CAPTION_TYPES) : s;
  return drawOptions({ ...refilled, skips: s.skips + 1, round: Math.max(1, s.round) }, ctx);
}

// ───────────────────────────────────────────────────────────── captions

/**
 * Validates (and accepts) a caption display before acceptance (shared selection decision 5): a caption
 * "filled at reveal" or a written one gets its names now; visible names never change. Nothing changes
 * on refusal. The photo carries no names.
 */
function acceptCaption(s: MemeState, entries: Entry[], ctx: GameContext): { ok: true; deck: DeckState; caption: MemeCaption; used: string[] } | { ok: false } {
  const e = entries[0]!;
  if (!ctx.content || !s.deck) {
    if ('card' in e) return { ok: false };
    const text = e.write.trim();
    return { ok: true, deck: s.deck ?? newDeckState(), caption: { kind: 'written', text, ...detect(text), translationAr: null }, used: e.blank ? [e.blank] : [] };
  }
  const deckIds = 'card' in e ? [e.card] : [];
  const written: DisplayPart[] = 'write' in e ? [{ card: 'custom:caption', slots: parseTemplate(e.write.trim()).slots, names: null }] : [];
  const r = acceptCombination(ctx.content, s.deck, [], deckIds, ctx.rng, written);
  if (!r.ok) return { ok: false };
  if ('card' in e) {
    const rec = r.state.draws[e.card]!;
    return { ok: true, deck: r.state, caption: { kind: 'card', text: rec.display.text ?? '', dir: rec.display.dir, language: rec.display.language, translationAr: rec.display.translationAr?.text ?? null }, used: [e.card] };
  }
  const text = fillWritten(e.write.trim(), r.extraNames[0] ?? {}, ctx);
  return { ok: true, deck: r.state, caption: { kind: 'written', text, ...detect(text), translationAr: null }, used: e.blank ? [e.blank] : [] };
}

/** Timeout (decisions.md §11 "missed pick → random card played"): the highlighted card if legal, else a random legal caption. */
function completeCaption(s: MemeState, player: string, start: Entry[], ctx: GameContext): { deck: DeckState; caption: MemeCaption; used: string[] } | null {
  const first = start.find((e) => 'card' in e);
  if (first && !entriesIssue(s, player, [first], 1)) {
    const r = acceptCaption(s, [first], ctx);
    if (r.ok) return r;
  }
  for (const id of shuffledHandCards(s, player, [], ctx).slice(0, 60)) {
    const r = acceptCaption(s, [{ card: id }], ctx);
    if (r.ok) return r;
  }
  return null; // nothing playable → sits this round out
}

function photoRef(p: MemePhoto | null): string | null {
  if (!p) return null;
  return p.kind === 'card' ? `p:${p.photo}` : `t:${p.temp}`;
}

// ───────────────────────────────────────────────────────────── module

export const memeGame: GameModule<MemeState> = {
  key: 'meme',
  /** Live timer editing (2026-12-14): setting → the state field the phases read (applies from the next phase). */
  timerFields: { pickSeconds: 'pickTimer', uploadSeconds: 'uploadTimer' },
  settingsSpec: MEME_SETTINGS,
  minPlayers: MIN_PLAYERS.meme,
  adaptiveDefaults: (n) => ({ scoreboardEvery: scoreboardEveryFor(n), target: memeTargetFor(n) }),

  setup(ctx) {
    const players = [...ctx.players];
    const starter = ctx.starter && players.includes(ctx.starter) ? ctx.starter : players[0]!;
    const writeMode = (ctx.settings.writeMode as WriteMode) === 'blanks' ? 'blanks' : 'slot';
    const s: MemeState = {
      stage: 'intro',
      round: 0,
      skips: 0,
      players,
      joinOrder: [...ctx.joinOrder],
      starter,
      judge: starter,
      roundWinner: null,
      target: Number(ctx.settings.target ?? 4),
      handSize: Number(ctx.settings.handSize ?? 7),
      pickTimer: secondsToTimer(ctx.settings.pickSeconds ?? 60),
      uploadTimer: secondsToTimer(ctx.settings.uploadSeconds ?? 60),
      optionCount: Number(ctx.settings.options ?? 4),
      swapHand: ctx.settings.swapHand !== false,
      swaps: Number(ctx.settings.swaps ?? 2),
      writeMode,
      showExample: ctx.settings.showExample !== false,
      scoreEvery: String(ctx.settings.scoreboardEvery ?? '4'),
      scoreMs: Number(ctx.settings.scoreboardSeconds ?? 10) * 1000,
      scoreCheck: false,
      examplePhoto: pickExamplePhoto(ctx),
      deck: ctx.content ? newDeckState() : null,
      offers: [],
      photo: null,
      pendingUpload: null,
      photoLost: false,
      hands: Object.fromEntries(players.map((p) => [p, []])),
      swapsUsed: {},
      blanksLeft: writeMode === 'blanks' ? Number(ctx.settings.blankCards ?? 5) : 0,
      blankSeq: 0,
      whitePool: ctx.content ? countDrawable(ctx.content, { cardTypes: CAPTION_TYPES }) : 0,
      whitesDealt: 0,
      plays: [],
      flipped: [],
      focus: null,
      winnerIdx: null,
      wins: {},
      completed: [],
      exhausted: false,
      uploads: [],
    };
    // Intro: everyone's caption hand is dealt (decisions.md §11 Intro row).
    return refill(s, players, ctx, CAPTION_TYPES);
  },

  checkSetup(ctx) {
    if (ctx.players.length < 3) return 'notAllowed'; // a judge + at least two captions (same as CAH)
    if (ctx.content && ctx.settings.writeMode !== 'slot' && countDrawable(ctx.content, { cardTypes: CAPTION_TYPES }) < ctx.players.length - 1) return 'contentExhausted';
    if (ctx.content && ctx.settings.writeMode === 'slot' && countDrawable(ctx.content, { cardTypes: CAPTION_TYPES }) < 1) return 'contentExhausted';
    return null;
  },

  phase(s): PhaseInfo {
    const id = `r${s.round}.${s.skips}:${s.stage}`;
    switch (s.stage) {
      case 'intro':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.starter, roleHolder: s.starter };
      case 'choosing':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.judge };
      case 'uploading':
        // design.md Topic 6: "Judge uploading a photo" has a timer and +30 s.
        return { id, submitters: [], timer: s.uploadTimer, addTimeAllowed: true, anonymous: false, nextBy: null, roleHolder: s.judge };
      case 'playing':
        return { id, submitters: nonJudges(s).filter((p) => canPlay(s, p)), timer: s.pickTimer, addTimeAllowed: true, anonymous: true, nextBy: null, roleHolder: s.judge };
      case 'reading':
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.judge };
      case 'result':
        // decisions.md §11 (changed 2026-12-05) + design.md Topic 5: THIS round's judge taps Next.
        return { id, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.judge, roleHolder: s.judge };
      case 'scoreboard':
        // periodic standings (owner 2026-12-13): advance by themselves; the judge may Continue sooner
        return { id, submitters: [], timer: s.scoreMs ?? 10_000, addTimeAllowed: false, anonymous: false, nextBy: s.judge, roleHolder: s.judge };
    }
  },

  validateSubmission(s, playerId, payload, ctx) {
    if (s.stage !== 'playing') return 'wrongPhase';
    if (playerId === s.judge) return 'notYourTurn';
    const entries = parseEntries(payload, 1);
    if (!entries) return 'invalidPayload';
    const issue = entriesIssue(s, playerId, entries, 1);
    if (issue) return issue;
    if (!ctx) return null;
    return acceptCaption(s, entries, ctx).ok ? null : 'combinationNotAllowed';
  },

  onPhaseEnd(s, input, ctx) {
    if (s.stage === 'scoreboard') return { ok: true, state: startRound(s, nextJudge(s), s.round + 1, ctx) };
    if (s.stage === 'uploading') {
      // Inherited timeout rule (owner-review default, like CAH's "highlighted draft is played"): an upload
      // already previewed is used; nothing uploaded → back to the photo options.
      if (s.pendingUpload) return { ok: true, state: { ...s, stage: 'playing', photo: { kind: 'temp', temp: s.pendingUpload }, uploads: [...(s.uploads ?? []), s.pendingUpload], pendingUpload: null, offers: [] } };
      return { ok: true, state: { ...s, stage: 'choosing' } };
    }
    if (s.stage === 'playing') {
      let next = s;
      const plays: MemePlay[] = [];
      const byPlayer = new Map<string, SubmissionEntry>(input.entries.map((e) => [e.playerId, e]));
      for (const p of nonJudges(s)) {
        if (!next.players.includes(p)) continue;
        const entry = byPlayer.get(p);
        const entries = entry ? (parseEntries(entry.payload, 1) ?? []) : [];
        let accepted: { deck: DeckState; caption: MemeCaption; used: string[] } | null = null;
        if (entry && entries.length && !entriesIssue(next, p, entries, 1)) {
          const r = acceptCaption(next, entries, ctx);
          if (r.ok) accepted = r;
        }
        if (!accepted) accepted = completeCaption(next, p, entries, ctx);
        if (!accepted) continue;
        next = { ...removeFromHand(next, p, accepted.used), deck: accepted.deck };
        if (ctx.content) {
          let deck = accepted.deck;
          for (const id of accepted.used) if (deck.draws[id]) deck = showDraw(ctx.content, deck, id) ?? deck;
          next = { ...next, deck };
        }
        plays.push({ author: p, caption: accepted.caption });
      }
      if (!plays.length) return { ok: true, state: { ...next, exhausted: true } };
      // anonymous: shuffled on the server, never in arrival order (design.md Topic 5)
      return { ok: true, state: { ...next, stage: 'reading', plays: withPlayIds(shuffle(plays, ctx.rng), ctx.rng), flipped: [], focus: null } };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  onNext(s, ctx) {
    if (s.stage === 'intro') return { ok: true, state: startRound(s, s.judge, 1, ctx) };
    // Next round (owner 2026-12-13): ONE tap — the next round, or first the periodic standings when due
    if (s.stage === 'result') {
      // owner 2026-12-15: on the deciding result the judge's Next reveals the winner (no new round is dealt)
      if (cahWinner(ctx.scores ?? {}, s.target, s.players)) return { ok: true, state: { ...s, over: true, scoreCheck: false } };
      if (checkpointDue(s.scoreEvery ?? '4', s.completed.length)) return { ok: true, state: { ...s, stage: 'scoreboard', scoreCheck: false } };
      return { ok: true, state: startRound({ ...s, scoreCheck: false, final: false }, nextJudge(s), s.round + 1, ctx) };
    }
    if (s.stage === 'scoreboard') return { ok: true, state: startRound(s, nextJudge(s), s.round + 1, ctx) };
    return { ok: false, code: 'wrongPhase' };
  },

  handleAction(s, playerId, action, ctx) {
    const open = scoreCheckAction(action);
    if (open !== null) {
      // Score Check: this round's judge, on the completed result only; view-only (no phase change)
      if (s.stage !== 'result') return { ok: false, code: 'wrongPhase' };
      if (playerId !== s.judge) return { ok: false, code: 'notYourTurn' };
      return { ok: true, state: { ...s, scoreCheck: open } };
    }
    const a = (action ?? {}) as { type?: string; drawId?: unknown; index?: unknown; playId?: unknown; temp?: unknown };
    if (a.type === 'swap') return swapHand(s, playerId, ctx, CAPTION_TYPES, ['choosing', 'uploading', 'playing'].includes(s.stage));
    // Sent by the SERVER's upload endpoint only (phones' gameActions with a "server:" type are refused by
    // the realtime bridge): the processed upload is in memory under this opaque reference.
    if (a.type === 'server:uploaded') {
      if (playerId !== s.judge) return { ok: false, code: 'notYourTurn' };
      if (typeof a.temp !== 'string' || !TEMP_REF.test(a.temp)) return { ok: false, code: 'invalidPayload' };
      if (s.stage === 'uploading') return { ok: true, state: { ...s, pendingUpload: a.temp } };
      // approved crash exception: after a restart the judge re-uploads the same photo
      if (s.photoLost && ['playing', 'reading'].includes(s.stage)) return { ok: true, state: { ...s, photo: { kind: 'temp', temp: a.temp }, uploads: [...(s.uploads ?? []), a.temp], photoLost: false } };
      return { ok: false, code: 'wrongPhase' };
    }
    if (s.stage === 'choosing') {
      if (playerId !== s.judge) return { ok: false, code: 'notYourTurn' };
      if (a.type === 'upload') return { ok: true, state: { ...s, stage: 'uploading', pendingUpload: null } };
      if (a.type === 'pick' && typeof a.drawId === 'string' && s.offers.includes(a.drawId) && s.deck && ctx.content) {
        const deck = pickDraw(ctx.content, s.deck, a.drawId);
        const photo = deck?.draws[a.drawId]?.display.photo;
        if (!deck || !photo) return { ok: false, code: 'stalePhase' };
        return { ok: true, state: { ...s, stage: 'playing', deck, offers: [], photo: { kind: 'card', drawId: a.drawId, photo } } };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    if (s.stage === 'uploading') {
      if (playerId !== s.judge) return { ok: false, code: 'notYourTurn' };
      if (a.type === 'backToOptions') return { ok: true, state: { ...s, stage: 'choosing', pendingUpload: null } };
      if (a.type === 'usePhoto') {
        if (!s.pendingUpload) return { ok: false, code: 'wrongPhase' };
        return { ok: true, state: { ...s, stage: 'playing', photo: { kind: 'temp', temp: s.pendingUpload }, uploads: [...(s.uploads ?? []), s.pendingUpload], pendingUpload: null, offers: [] } };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    if (s.photoLost && a.type === 'restartRound' && ['playing', 'reading'].includes(s.stage)) {
      // approved crash exception: the lost upload is unavailable → restart this round with another photo
      // (same judge, fresh options; completed rounds' scores are untouched).
      if (playerId !== s.judge) return { ok: false, code: 'notYourTurn' };
      return { ok: true, state: restartRound(s, ctx) };
    }
    if (s.stage === 'reading') {
      if (playerId !== s.judge) return { ok: false, code: 'notYourTurn' };
      if (s.photoLost) return { ok: false, code: 'wrongPhase' }; // the photo must be back first
      if (a.type !== 'flip' && a.type !== 'winner') return { ok: false, code: 'invalidPayload' };
      // by stable play id (same fix as CAH): a caption that left the reading is refused, never re-mapped by position
      const ref = resolvePlay(s.plays, a);
      if (!ref.ok) return { ok: false, code: ref.code };
      const index = ref.index;
      if (a.type === 'flip') {
        const flipped = s.flipped.includes(index) ? s.flipped : [...s.flipped, index];
        return { ok: true, state: { ...s, flipped, focus: index } };
      }
      if (a.type === 'winner') {
        if (s.flipped.length < s.plays.length) return { ok: false, code: 'wrongPhase' }; // flip every caption first
        const play = s.plays[index]!;
        const author = play.author;
        const wins = { ...s.wins };
        if (!s.completed.includes(s.round) && !(wins[author] ?? []).some((w) => w.round === s.round)) {
          // owner 2026-12-10: an uploaded round keeps its in-memory photo for the recap (until the game is left)
          const photo = s.photo?.kind === 'card' ? s.photo.photo : null;
          const temp = s.photo?.kind === 'temp' ? s.photo.temp : null;
          wins[author] = [...(wins[author] ?? []), { id: `r${s.round}`, round: s.round, caption: { text: play.caption.text, dir: play.caption.dir }, photo, temp, uploaded: s.photo?.kind === 'temp' }];
        }
        const after = { ...(ctx.scores ?? {}), [author]: (ctx.scores?.[author] ?? 0) + (s.completed.includes(s.round) ? 0 : 1) };
        let next: MemeState = { ...s, final: !!cahWinner(after, s.target, s.players), stage: 'result', roundWinner: author, winnerIdx: index, focus: index, wins, completed: [...new Set([...s.completed, s.round])] };
        next = refill(next, nonJudges(next), ctx, CAPTION_TYPES); // hands refill after the round
        return { ok: true, state: next, awards: s.completed.includes(s.round) ? {} : { [author]: 1 } };
      }
      return { ok: false, code: 'invalidPayload' };
    }
    return { ok: false, code: 'wrongPhase' };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    const isJudge = s.judge === playerId;
    if (mode === 'timeoutRules' && !isJudge) return s;
    let next: MemeState = s;
    if (mode !== 'timeoutRules') {
      next = releaseHand(s, playerId);
      // a removed player's anonymous caption leaves the reading (same as CAH)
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
      const judge = nextJudge({ ...next, roundWinner: null, judge: playerId, players: next.players.filter((p) => p !== playerId) });
      if (s.stage === 'result' || s.stage === 'scoreboard') return { ...next, judge, scoreCheck: false }; // the round is complete: the new judge taps Next
      if (s.stage === 'intro') return { ...next, judge, starter: next.players.includes(s.starter) ? s.starter : judge };
      // an unfinished round loses its judge → thrown away; the new judge gets fresh photo options
      const refilled = refill({ ...next, judge }, next.players.filter((p) => p !== judge), ctx, CAPTION_TYPES);
      return drawOptions({ ...refilled, judge, skips: s.skips + 1, round: Math.max(1, s.round) }, ctx);
    }
    if (s.stage === 'intro' && s.starter === playerId) return { ...next, starter: next.players[0]! };
    return next;
  },

  skipRound(s, ctx) {
    // ⚙️ Skip round (approved rule): an UNFINISHED round is thrown away — nobody scores — and the SAME
    // judge gets fresh photo options. A completed round (result / scoreboard) is never replayed: Skip
    // starts the next round with the next judge.
    if (s.stage === 'result' || s.stage === 'scoreboard') return startRound({ ...s, scoreCheck: false }, nextJudge(s), s.round + 1, ctx);
    return restartRound(s, ctx);
  },

  recovered(s) {
    // Approved crash exception (2026-12-06): a server restart loses the in-memory upload. Before it was
    // confirmed → back to the photo options. Confirmed (playing / reading) → the judge re-uploads the same
    // photo, or restarts the round with another photo. A completed round just shows no photo. Earlier
    // winning rounds keep their caption; their lost upload shows the recap placeholder (never persisted).
    if (!s.uploads?.length && s.photo?.kind !== 'temp' && s.stage !== 'uploading') return s;
    const base: MemeState = { ...s, uploads: [] };
    if (base.stage === 'uploading') return { ...base, stage: 'choosing', pendingUpload: null };
    if (base.photo?.kind === 'temp' && (base.stage === 'playing' || base.stage === 'reading')) return { ...base, photoLost: true };
    if (base.photo?.kind === 'temp') return { ...base, photo: null };
    return base;
  },

  tempPhotos(s) {
    // owner 2026-12-10: confirmed uploads stay for the whole game (recap included); an unconfirmed preview only
    // while it is pending — a replaced / abandoned preview is dropped at once
    return [...new Set([s.pendingUpload, ...(s.uploads ?? []), s.photo?.kind === 'temp' && !s.photoLost ? s.photo.temp : null].filter((x): x is string => !!x))];
  },

  contentExhausted: (s) => s.exhausted,
  deck: (s) => s.deck,
  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],
  checkWinner(s, scores) {
    // the deciding result stays on screen until the judge taps Next (owner 2026-12-15) — score edits included
    if (s.stage === 'result' && !s.over) return { kind: 'none' };
    const w = cahWinner(scores, s.target, s.players);
    return w ? { kind: 'winners', winners: [w] } : { kind: 'none' };
  },

  projectorView(s, scores) {
    const showPhoto = ['playing', 'reading', 'result'].includes(s.stage) && !s.photoLost;
    return {
      meme: true,
      stage: s.stage,
      round: s.round,
      judge: s.judge,
      starter: s.starter,
      players: s.players,
      settings: { target: s.target, handSize: s.handSize, showExample: s.showExample, writeMode: s.writeMode, swapHand: s.swapHand, swaps: s.swaps, options: s.optionCount },
      // the projector shows the photo for the whole round (decisions.md §11)
      photo: showPhoto ? { photoRef: photoRef(s.photo) } : null,
      photoLost: s.photoLost,
      example: s.stage === 'intro' && s.showExample && s.examplePhoto ? { photoRef: `p:${s.examplePhoto}` } : null,
      uploading: s.stage === 'uploading',
      captions:
        s.stage === 'reading'
          ? s.plays.map((p, i) => (s.flipped.includes(i) ? { flipped: true, text: p.caption.text, dir: p.caption.dir } : { flipped: false }))
          : s.stage === 'result'
            ? s.plays.map((p, i) => ({ flipped: true, text: p.caption.text, dir: p.caption.dir, author: p.author, winner: i === s.winnerIdx }))
            : [],
      focus: s.stage === 'reading' || s.stage === 'result' ? s.focus : null,
      roundWinner: s.stage === 'result' || s.stage === 'scoreboard' ? s.roundWinner : null,
      nextJudge: s.stage === 'result' || s.stage === 'scoreboard' ? nextJudge(s) : null,
      final: s.stage === 'result' && !!cahWinner(scores, s.target, s.players),
      scores: s.stage === 'result' || s.stage === 'scoreboard' ? scores : null,
      scoreCheck: s.scoreCheck && s.stage === 'result' ? standings(s.players, scores) : null,
      scoreEvery: s.scoreEvery ?? '4',
      finalScores: scores,
      // public once won: winning captions + their photo (library photo, or the in-memory upload while it exists)
      wins: Object.fromEntries(Object.entries(s.wins).map(([k, list]) => [k, list.map((w) => ({ id: w.id, round: w.round, caption: w.caption, photo: w.photo ? { photoRef: `p:${w.photo}` } : w.temp ? { photoRef: `t:${w.temp}` } : null, uploaded: w.uploaded }))])),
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
      meme: true,
      stage: s.stage,
      round: s.round,
      judge: s.judge,
      isJudge,
      isStarter: s.starter === me,
      players: s.players,
      settings: { target: s.target, handSize: s.handSize, showExample: s.showExample, writeMode: s.writeMode, swapHand: s.swapHand, swaps: s.swaps, options: s.optionCount },
      // judge-only, while choosing: the private photo options (players' phones never get a photo)
      options:
        isJudge && s.stage === 'choosing' && deck
          ? s.offers.map((id) => deck.draws[id]).filter((r) => r?.display.photo).map((r) => ({ drawId: r!.drawId, photo: { photoRef: `p:${r!.display.photo}` } }))
          : [],
      // judge-only: the upload preview (before confirming)
      preview: isJudge && s.stage === 'uploading' && s.pendingUpload ? { photoRef: `t:${s.pendingUpload}` } : null,
      photoLost: s.photoLost,
      // this player's OWN private caption hand
      hand: (s.hands[me] ?? []).map((h) => (h.kind === 'blank' ? { id: h.id, kind: 'blank' as const } : card(h.id))).filter(Boolean),
      swapsLeft: s.swapHand ? Math.max(0, s.swaps - (s.swapsUsed[me] ?? 0)) : 0,
      captions:
        s.stage === 'reading' && isJudge
          ? s.plays.map((p, i) => (s.flipped.includes(i) ? { id: playIdOf(p, i), flipped: true, text: p.caption.text, dir: p.caption.dir, translationAr: p.caption.translationAr } : { id: playIdOf(p, i), flipped: false }))
          : s.stage === 'result'
            ? s.plays.map((p, i) => ({ flipped: true, text: p.caption.text, dir: p.caption.dir, author: p.author, winner: i === s.winnerIdx }))
            : [],
      flippedCount: s.stage === 'reading' ? s.flipped.length : 0,
      playCount: s.stage === 'reading' ? s.plays.length : 0,
      focus: isJudge && s.stage === 'reading' ? s.focus : null,
      myPlay: myPlay ? { text: myPlay.caption.text, dir: myPlay.caption.dir } : null,
      roundWinner: s.stage === 'result' || s.stage === 'scoreboard' ? s.roundWinner : null,
      nextJudge: s.stage === 'result' || s.stage === 'scoreboard' ? nextJudge(s) : null,
      final: s.stage === 'result' && !!s.final,
      // own winning captions only — phones never receive meme photos (decisions.md §11)
      myWins: (s.wins[me] ?? []).map((w) => ({ id: w.id, round: w.round, caption: w.caption })),
      canScoreCheck: s.stage === 'result' && isJudge,
      scoreCheckOpen: !!s.scoreCheck && s.stage === 'result',
      exhausted: s.exhausted,
    };
  },
};
