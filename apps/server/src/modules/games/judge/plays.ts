import { randomInt, type Rng } from '../../engine/random';

/**
 * Stable identity for the anonymous answers a judge reads (CAH, What Do You Meme).
 *
 * Owner review 2026-12-12 (CAH scoring investigation): the judge's phone used to name the winning
 * answer by its POSITION in the shuffled list. When an answer leaves the reading (its author is
 * removed, kicked or leaves), every later answer shifts one place while the phase id stays the same,
 * so a selection made before the change could award the point — and the next-judge role — to the
 * author who slid into that slot. Each answer now carries a random opaque id, assigned once when the
 * answers are shuffled; the judge's flip / winner actions name that id, and an id that is no longer
 * in the reading is refused as stale instead of being re-interpreted.
 *
 * The id is random (never derived from the author, the join order or the arrival order) and is only
 * ever sent to the judge, so it reveals nothing about who wrote what.
 */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

function token(rng: Rng): string {
  let out = '';
  for (let i = 0; i < 10; i += 1) out += ALPHABET[randomInt(rng, ALPHABET.length)];
  return out;
}

/** Gives every play a fresh unique random id (called right after the server shuffle). */
export function withPlayIds<T extends object>(plays: readonly T[], rng: Rng): (T & { id: string })[] {
  const used = new Set<string>();
  return plays.map((p) => {
    let id = token(rng);
    while (used.has(id)) id = token(rng);
    used.add(id);
    return { ...p, id };
  });
}

/** The id a client sees for a play; plays saved before ids existed get a positional fallback. */
export function playIdOf(play: { id?: string }, index: number): string {
  return play.id ?? `legacy-${index}`;
}

export type PlayRef = { ok: true; index: number } | { ok: false; code: 'invalidPayload' | 'stalePhase' };

/**
 * Resolves the judge's reference to a play. `playId` is the only accepted form for plays that carry an
 * id; an unknown id (that answer has left the reading) is `stalePhase`. A bare `index` is honoured only
 * for plays saved before ids existed (crash-resumed legacy state), never for id-carrying plays.
 */
export function resolvePlay(plays: readonly { id?: string }[], ref: { playId?: unknown; index?: unknown }): PlayRef {
  if (typeof ref.playId === 'string' && ref.playId) {
    const index = plays.findIndex((p, i) => playIdOf(p, i) === ref.playId);
    return index >= 0 ? { ok: true, index } : { ok: false, code: 'stalePhase' };
  }
  const legacy = plays.length > 0 && plays.every((p) => !p.id);
  if (legacy && typeof ref.index === 'number' && Number.isInteger(ref.index) && ref.index >= 0 && ref.index < plays.length) return { ok: true, index: ref.index };
  return { ok: false, code: 'invalidPayload' };
}
