import { randomInt, type Rng } from '../engine/random';

/**
 * Sounds Fishy 👤 Personal question (decisions.md §9, approved feature kept 2026-12-08).
 *
 * Enforced here (structured rules only):
 *  - the writer is a RANDOM player taking part in the round who is NOT the Guesser
 *    (players out of the game or absent are never chosen);
 *  - question + real answer are both required (trimmed, non-empty); nothing else is asked for;
 *  - the record is TEMPORARY: it lives only in the game state, is never saved as a card, never gets a
 *    card ID, never enters Seen or the repetition history, and disappears with the game.
 *  - the question is public once sent; the real answer is a secret routed by the game module
 *    (Kipper / Red Herrings — never the Guesser before the reveal).
 *
 * Limitation (documented, by design): private restrictions are keyed to card IDs, topics and named
 * player slots. Free text typed by a player — and anything said out loud — has none of these, so the
 * server cannot know who or what it is about. No AI moderation, keyword guessing or extra input
 * field is used (owner decision 2026-12-08). The fish dealing and Guesser rules stay unchanged.
 */

export interface PersonalQuestion {
  kind: 'personal';
  /** Opaque id inside the game state (not a card ID). */
  ref: string;
  writer: string;
  question: string;
  answer: string;
}

/** Random writer among the eligible players, never the Guesser. null = nobody can write. */
export function pickPersonalWriter(playersInRound: readonly string[], guesser: string, unavailable: readonly string[], rng: Rng): string | null {
  const eligible = playersInRound.filter((p) => p !== guesser && !unavailable.includes(p));
  return eligible.length ? eligible[randomInt(rng, eligible.length)]! : null;
}

export type PersonalQuestionResult = { ok: true; value: PersonalQuestion } | { ok: false; code: 'notYourTurn' | 'invalidPayload' };

/** Accepts the writer's submission (only from the chosen writer). */
export function acceptPersonalQuestion(ref: string, expectedWriter: string, from: string, payload: unknown): PersonalQuestionResult {
  if (from !== expectedWriter) return { ok: false, code: 'notYourTurn' };
  const p = payload as { question?: unknown; answer?: unknown } | null;
  const question = typeof p?.question === 'string' ? p.question.trim() : '';
  const answer = typeof p?.answer === 'string' ? p.answer.trim() : '';
  if (!question || !answer) return { ok: false, code: 'invalidPayload' };
  return { ok: true, value: { kind: 'personal', ref, writer: from, question, answer } };
}

/** Public part (projector + every phone): the question only. */
export function personalQuestionPublic(q: PersonalQuestion): { kind: 'personal'; ref: string; question: string } {
  return { kind: 'personal', ref: q.ref, question: q.question };
}
