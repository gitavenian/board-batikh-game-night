/**
 * Score Check + periodic scoreboards (owner correction 2026-12-13; shared by Herd, CAH, Meme, Sounds Fishy, Enough
 * About You and — later — Hues and Cues. Quiplash stays fully automatic; Wavelength keeps live team scores).
 *
 * - The round RESULT stays on screen for discussion. The current role holder (reader / judge / Guesser / subject)
 *   has two actions: Score Check (optional) and Next round (the ONE mandatory progression step).
 * - Score Check is view-only: it opens the current overall standings on the projector and closes back to the same
 *   result. It never advances the game, awards points, consumes a round, changes the role holder or the
 *   periodic schedule (it is a flag in the game state, not a phase: the phase id and its timer are unchanged).
 * - Periodic scoreboard (setting `scoreboardEvery`): when the COMPLETED, scored round count reaches a checkpoint,
 *   the single Next round tap shows the standings first; they advance by themselves after `scoreboardSeconds`
 *   (the role holder may tap Continue sooner — optional, never required). Otherwise Next round starts the next
 *   round directly. Skipped (unfinished) rounds are not counted. Final rankings / winner screens always appear.
 * Working defaults (owner recommendations, recorded transparently): Herd / CAH / Meme every 4 completed rounds;
 * Sounds Fishy / Enough About You halfway through the rotation.
 */
export const SCOREBOARD_EVERY = ['1', '2', '3', '4', '5', 'half', 'never'] as const;
export const SCOREBOARD_EVERY_NO_HALF = ['1', '2', '3', '4', '5', 'never'] as const;
export type ScoreboardEvery = (typeof SCOREBOARD_EVERY)[number];

export function scoreboardSettings(def: ScoreboardEvery, allowHalf: boolean) {
  return {
    scoreboardEvery: { kind: 'enum', default: def, options: allowHalf ? SCOREBOARD_EVERY : SCOREBOARD_EVERY_NO_HALF },
    scoreboardSeconds: { kind: 'int', default: 10, min: 5, max: 30 },
  } as const;
}

/**
 * Is a periodic scoreboard due after `completed` completed, scored rounds?  `total` = rounds in the whole game when
 * the game has a fixed length (rotation games), for 'half'. The last round never gets one (the final rankings follow).
 */
export function checkpointDue(every: unknown, completed: number, total?: number | null): boolean {
  if (completed <= 0 || every === 'never' || every === undefined || every === null) return false;
  if (total && completed >= total) return false;
  // owner 2026-12-13 (HC-6 / SB-1): halfway = rounded DOWN (9 turns → after turn 4)
  if (every === 'half') return !!total && total > 1 && completed === Math.floor(total / 2);
  const n = Number(every);
  return Number.isInteger(n) && n > 0 && completed % n === 0;
}

/** The Score Check toggle action (role holder only, completed-result stage only). */
export function scoreCheckAction(action: unknown): boolean | null {
  const a = (action ?? {}) as { type?: unknown; open?: unknown };
  return a.type === 'scoreCheck' && typeof a.open === 'boolean' ? a.open : null;
}

/** Standings for the Score Check overlay: current scores (+ a round's pending points where a game applies them on Next). */
export function standings(players: readonly string[], scores: Readonly<Record<string, number>>, pending?: Readonly<Record<string, number>> | null): Record<string, number> {
  return Object.fromEntries(players.map((p) => [p, (scores[p] ?? 0) + (pending?.[p] ?? 0)]));
}
