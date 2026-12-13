/** Per-player history resets (owner D5 2026-12-14): each game's Seen separately, and Enough About You Asked. */
export type ResetKind = 'seen' | 'seen-quiplash' | 'seen-wavelength' | 'asked';
export const RESET_LABEL: Record<ResetKind, string> = {
  seen: 'Sounds Fishy Seen',
  'seen-quiplash': 'Quiplash Seen',
  'seen-wavelength': 'Wavelength Seen',
  asked: 'Enough About You Asked',
};
