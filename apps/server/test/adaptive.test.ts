import { describe, expect, it } from 'vitest';
import { seededRng } from '../src/modules/engine';
import { cahGame } from '../src/modules/games/cah/cah';
import { eayGame } from '../src/modules/games/eay/eay';
import { fishyGame } from '../src/modules/games/fishy/fishy';
import { herdGame } from '../src/modules/games/herd/herd';
import { huesGame } from '../src/modules/games/hues/hues';
import { memeGame } from '../src/modules/games/meme/meme';
import { quiplashGame } from '../src/modules/games/quiplash/quiplash';
import { MIN_PLAYERS, fishyRotationsFor, huesRotationsFor, memeTargetFor, scoreboardEveryFor } from '../src/modules/games/shared/adaptive';
import { checkSetting } from '../src/modules/engine/settings';

/** Adaptive settings tables + minimums (owner 2026-12-13): boundaries, every value inside its setting's range. */
describe('adaptive defaults', () => {
  it('Herd / CAH / Meme periodic standings: 3–5 → 2 · 6–7 → 3 · 8–9 → 4 · 10+ → 5', () => {
    expect([3, 4, 5, 6, 7, 8, 9, 10, 12].map(scoreboardEveryFor)).toEqual(['2', '2', '2', '3', '3', '4', '4', '5', '5']);
    for (const g of [herdGame, cahGame, memeGame]) for (const n of [3, 6, 8, 10]) expect(g.adaptiveDefaults!(n).scoreboardEvery).toBe(scoreboardEveryFor(n));
  });
  it('Meme target: 3 → 7 · 4–5 → 5 · 6–10 → 4 · 11+ → 3 (inside the 3–10 range)', () => {
    expect([3, 4, 5, 6, 10, 11, 14].map(memeTargetFor)).toEqual([7, 5, 5, 4, 4, 3, 3]);
    for (const n of [3, 4, 6, 11]) expect(checkSetting(memeGame.settingsSpec, 'target', memeGame.adaptiveDefaults!(n).target).ok).toBe(true);
  });
  it('Sounds Fishy rotations 4–5 → 2 · 6+ → 1; Hues 3–6 → 2 · 7+ → 1 (valid settings)', () => {
    expect([4, 5, 6, 9].map(fishyRotationsFor)).toEqual([2, 2, 1, 1]);
    expect([3, 6, 7, 9].map(huesRotationsFor)).toEqual([2, 2, 1, 1]);
    for (const n of [4, 6]) expect(checkSetting(fishyGame.settingsSpec, 'rotations', fishyGame.adaptiveDefaults!(n).rotations).ok).toBe(true);
    for (const n of [3, 7]) expect(checkSetting(huesGame.settingsSpec, 'rotations', huesGame.adaptiveDefaults!(n).rotations).ok).toBe(true);
  });
  it('unchanged defaults: Herd target 8, CAH target 5, EAY / Quiplash have no adaptive values', () => {
    expect(herdGame.settingsSpec.target!.default).toBe(8);
    expect(cahGame.settingsSpec.target!.default).toBe(5);
    expect(eayGame.adaptiveDefaults).toBeUndefined();
    expect(quiplashGame.adaptiveDefaults).toBeUndefined();
  });
  it('minimum participants on every module (server checkSetup agrees at the boundary)', () => {
    const table: [typeof herdGame | typeof cahGame | typeof memeGame | typeof fishyGame | typeof eayGame | typeof quiplashGame | typeof huesGame, number][] = [
      [herdGame, 3],
      [cahGame, 3],
      [memeGame, 3],
      [fishyGame, 4],
      [eayGame, 3],
      [quiplashGame, 4],
      [huesGame, 3],
    ];
    expect(MIN_PLAYERS.wavelength).toBe(4); // recorded for the Wavelength milestone
    for (const [g, min] of table) {
      expect((g as { minPlayers?: number }).minPlayers).toBe(min);
      const ps = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
      const below = (g as { checkSetup?: (c: unknown) => string | null }).checkSetup?.({ now: 0, rng: seededRng(1), settings: {}, players: ps(min - 1), joinOrder: ps(min - 1), starter: null });
      expect(below).toBe('notAllowed');
    }
  });
});
