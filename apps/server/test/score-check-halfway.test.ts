import { describe, expect, it } from 'vitest';
import { checkpointDue } from '../src/modules/games/shared/score-check';

/** Owner 2026-12-13 (HC-6 / SB-1 / clarification A): halfway standings are rounded DOWN; fixed intervals unchanged. */
describe('periodic standings checkpoint', () => {
  it('halfway = floor(total / 2) for odd and even totals', () => {
    const halfAt = (total: number) => Array.from({ length: total }, (_, i) => i + 1).filter((c) => checkpointDue('half', c, total));
    expect(halfAt(9)).toEqual([4]);
    expect(halfAt(5)).toEqual([2]);
    expect(halfAt(3)).toEqual([1]);
    expect(halfAt(10)).toEqual([5]);
    expect(halfAt(4)).toEqual([2]);
    expect(halfAt(2)).toEqual([1]);
    expect(halfAt(1)).toEqual([]); // a one-round game has no halfway board
  });
  it('fixed intervals (Herd / CAH / Meme adaptive 2/3/4/5) are unchanged; never after the last round', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].filter((c) => checkpointDue('4', c, 8))).toEqual([4]);
    expect([1, 2, 3, 4, 5, 6].filter((c) => checkpointDue('2', c))).toEqual([2, 4, 6]);
    expect(checkpointDue('never', 3, 9)).toBe(false);
  });
});
