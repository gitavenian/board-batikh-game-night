/**
 * Public game identifiers. Rules live only on the server (apps/server/src/modules/games).
 */
export const GAME_KEYS = ['cah', 'eay', 'meme', 'quiplash', 'herd', 'fishy', 'wavelength', 'hues'] as const;
export type GameKey = (typeof GAME_KEYS)[number];

export function isGameKey(value: unknown): value is GameKey {
  return typeof value === 'string' && (GAME_KEYS as readonly string[]).includes(value);
}

/** Display names as used in the menu (decisions.md §5). */
export const GAME_DISPLAY_NAMES: Readonly<Record<GameKey, string>> = {
  cah: 'Cards Against Humanity',
  eay: 'Enough About You',
  meme: 'What Do You Meme',
  quiplash: 'Quiplash',
  herd: 'Herd Mentality',
  fishy: 'Sounds Fishy',
  wavelength: 'Wavelength',
  hues: 'Hues and Cues',
};
