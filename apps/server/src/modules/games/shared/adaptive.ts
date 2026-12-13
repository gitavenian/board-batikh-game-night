/**
 * Adaptive setup defaults (owner 2026-12-13): computed from the players who actually take part in the selected
 * game — never the registered roster or the original group of nine. Applied only to settings the setup owner has
 * not changed (deliberate choices are never overwritten) and recomputed at Start with the real starting players.
 * Every value stays configurable within the setting's range.
 */
export const MIN_PLAYERS = { herd: 3, cah: 3, meme: 3, fishy: 4, eay: 3, quiplash: 4, hues: 3, wavelength: 4 } as const;

/** Herd / CAH / Meme periodic standings: 3–5 → every 2 · 6–7 → every 3 · 8–9 → every 4 · 10+ → every 5 completed rounds. */
export function scoreboardEveryFor(players: number): string {
  if (players <= 5) return '2';
  if (players <= 7) return '3';
  if (players <= 9) return '4';
  return '5';
}

/** What Do You Meme points to win: 3 → 7 · 4–5 → 5 · 6–10 → 4 · 11+ → 3. */
export function memeTargetFor(players: number): number {
  if (players <= 3) return 7;
  if (players <= 5) return 5;
  if (players <= 10) return 4;
  return 3;
}

/** Sounds Fishy Guesser rotations: 4–5 → 2 · 6+ → 1. */
export function fishyRotationsFor(players: number): number {
  return players <= 5 ? 2 : 1;
}

/** Hues and Cues cue-giver rotations: 3–6 → 2 · 7+ → 1. */
export function huesRotationsFor(players: number): number {
  return players <= 6 ? 2 : 1;
}
