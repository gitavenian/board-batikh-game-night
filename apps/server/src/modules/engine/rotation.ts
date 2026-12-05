import type { GameKey } from '@board-batikh/shared';

/**
 * 🔁 Rotating starter (decisions.md §4).
 * Games that use a starter are started by the next player in join order, wrapping around.
 * Quiplash and Wavelength have no starter and do NOT move the rotation.
 */
export const STARTER_GAMES: ReadonlySet<GameKey> = new Set<GameKey>(['cah', 'herd', 'fishy', 'meme', 'hues', 'eay']);

export function usesRotatingStarter(game: GameKey): boolean {
  return STARTER_GAMES.has(game);
}

export interface StarterPick {
  starter: string | null;
  /** Rotation position to store on the Night after this game starts. */
  nextRotationIndex: number;
}

/**
 * @param joinOrder   players in tonight's join order
 * @param rotationIndex current rotation position (Night.rotationIndex)
 * @param inGame      players taking part in this game (Start now may leave someone out)
 *
 * PROVISIONAL edge case (not settled in the docs — see CODE_PROGRESS.md): if the player whose
 * turn it is is not in this game, the next player in join order who is in the game starts, and
 * the rotation moves on past them.
 */
export function pickStarter(game: GameKey, joinOrder: readonly string[], rotationIndex: number, inGame: readonly string[]): StarterPick {
  if (!usesRotatingStarter(game) || joinOrder.length === 0) return { starter: null, nextRotationIndex: rotationIndex };
  const present = new Set(inGame);
  const n = joinOrder.length;
  for (let offset = 0; offset < n; offset += 1) {
    const index = (rotationIndex + offset) % n;
    const candidate = joinOrder[index]!;
    if (present.has(candidate)) return { starter: candidate, nextRotationIndex: (index + 1) % n };
  }
  return { starter: null, nextRotationIndex: rotationIndex };
}

/** Next player after `current` in join order among `eligible` (wraps). Used for passing roles on. */
export function nextInJoinOrder(joinOrder: readonly string[], current: string, eligible: readonly string[]): string | null {
  const allowed = new Set(eligible);
  const start = joinOrder.indexOf(current);
  const n = joinOrder.length;
  for (let offset = 1; offset <= n; offset += 1) {
    const candidate = joinOrder[(Math.max(start, 0) + offset) % n]!;
    if (allowed.has(candidate) && candidate !== current) return candidate;
  }
  return null;
}
