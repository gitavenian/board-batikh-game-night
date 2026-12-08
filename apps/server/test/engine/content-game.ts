/**
 * SYNTHETIC content test game — exercises the shared engine + content deck only. NOT a real game:
 * a guesser picks 1 of 2 drawn questions (marked Seen for everyone playing), the others submit an
 * answer, the guesser taps Next. When no options can be drawn the game reports content exhaustion.
 */
import type { GameModule } from '../../src/modules/engine';
import { nextInJoinOrder } from '../../src/modules/engine';
import { drawCards, markSeen, newDeckState, pickDraw, releaseDraw } from '../../src/modules/selection/deck';
import type { ContentSnapshot, DeckState, DisplayCard } from '../../src/modules/selection/types';

export interface ContentGameState {
  stage: 'choose' | 'answer' | 'result';
  round: number;
  guesser: string;
  players: string[];
  deck: DeckState;
  options: string[];
  picked: string | null;
  exhausted: boolean;
}

function offer(s: ContentGameState, content: ContentSnapshot | undefined, rng: { next(): number }): ContentGameState {
  if (!content) throw new Error('content snapshot missing');
  let deck = s.deck;
  for (const id of s.options) deck = releaseDraw(deck, id) ?? deck; // unpicked options go back
  const r = drawCards(content, deck, { cardTypes: ['question'], count: 2, unseenBy: [s.guesser], turnPlayer: s.guesser }, rng);
  if (!r.ok) return { ...s, deck, options: [], picked: null, exhausted: true, stage: 'choose' };
  return { ...s, deck: r.state, options: r.draws.map((d) => d.drawId), picked: null, exhausted: false, stage: 'choose' };
}

const display = (s: ContentGameState, id: string | null): DisplayCard | null => (id ? (s.deck.draws[id]?.display ?? null) : null);

export const contentGame: GameModule<ContentGameState> = {
  key: 'fishy',
  settingsSpec: { answerSeconds: { kind: 'seconds', default: 30, min: 10, max: 120, allowNoLimit: true } },

  setup(ctx) {
    const base: ContentGameState = { stage: 'choose', round: 1, guesser: ctx.starter ?? ctx.players[0]!, players: [...ctx.players], deck: newDeckState(), options: [], picked: null, exhausted: false };
    return offer(base, ctx.content, ctx.rng);
  },

  phase(s) {
    if (s.stage === 'answer') {
      return { id: `r${s.round}:answer`, submitters: s.players.filter((p) => p !== s.guesser), timer: 30_000, addTimeAllowed: true, anonymous: false, nextBy: null, roleHolder: s.guesser };
    }
    if (s.stage === 'result') return { id: `r${s.round}:result`, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: s.guesser, roleHolder: s.guesser };
    return { id: `r${s.round}:choose:${s.options.join(',')}`, submitters: [], timer: null, addTimeAllowed: false, anonymous: false, nextBy: null, roleHolder: s.guesser };
  },

  validateSubmission: (_s, _p, payload) => (typeof payload === 'string' && payload.trim() ? null : 'invalidPayload'),

  onPhaseEnd(s) {
    return { ok: true, state: { ...s, stage: 'result' }, awards: { [s.guesser]: 1 } };
  },

  onNext(s, ctx) {
    if (s.stage !== 'result') return { ok: false, code: 'wrongPhase' };
    const guesser = nextInJoinOrder(ctx.joinOrder, s.guesser, s.players) ?? s.guesser;
    return { ok: true, state: offer({ ...s, round: s.round + 1, guesser, options: [] }, ctx.content, ctx.rng) };
  },

  handleAction(s, playerId, action, ctx) {
    const a = action as { type?: string; drawId?: string };
    if (a?.type !== 'pick' || s.stage !== 'choose') return { ok: false, code: 'wrongPhase' };
    if (playerId !== s.guesser) return { ok: false, code: 'notYourTurn' };
    if (!a.drawId || !s.options.includes(a.drawId)) return { ok: false, code: 'invalidPayload' };
    const picked = pickDraw(ctx.content!, s.deck, a.drawId);
    if (!picked) return { ok: false, code: 'invalidPayload' };
    const seen = markSeen(picked, a.drawId, s.players)!;
    return { ok: true, state: { ...s, deck: seen, options: [], picked: a.drawId, stage: 'answer' } };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    const players = mode === 'timeoutRules' ? s.players : s.players.filter((p) => p !== playerId);
    const guesser = s.guesser === playerId ? (nextInJoinOrder(ctx.joinOrder, playerId, players.filter((p) => p !== playerId)) ?? s.guesser) : s.guesser;
    return { ...s, players, guesser };
  },

  skipRound(s, ctx) {
    return offer({ ...s, round: s.round + 1 }, ctx.content, ctx.rng); // fresh card(s), same guesser
  },

  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],
  checkWinner: (_s, scores) => (Math.max(...Object.values(scores)) >= 99 ? { kind: 'winners', winners: Object.keys(scores).filter((k) => scores[k]! >= 99) } : { kind: 'none' }),

  projectorView(s) {
    return { stage: s.stage, round: s.round, guesser: s.guesser, optionCount: s.options.length, question: display(s, s.picked)?.text ?? null };
  },

  playerView(s, playerId) {
    const isGuesser = playerId === s.guesser;
    const pickedSecret = s.picked ? s.deck.draws[s.picked]?.secrets.answer : undefined;
    return {
      stage: s.stage,
      isGuesser,
      options: isGuesser ? s.options.map((id) => display(s, id)) : [],
      question: display(s, s.picked)?.text ?? null,
      // the fish see the real answer; the Guesser never does before the reveal
      ...(isGuesser || !pickedSecret ? {} : { realAnswer: pickedSecret }),
    };
  },

  contentExhausted: (s) => s.exhausted,
  deck: (s) => s.deck,
};
