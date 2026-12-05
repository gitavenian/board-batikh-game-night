import { randomInt as cryptoRandomInt } from 'node:crypto';

/** Random source: returns a float in [0, 1). Injected so tests are deterministic. */
export interface Rng {
  next(): number;
}

/** Cryptographically strong RNG for real games (shuffles, random picks, targets). */
export const cryptoRng: Rng = { next: () => cryptoRandomInt(0, 2 ** 32) / 2 ** 32 };

/** Deterministic seeded RNG (mulberry32) — tests only. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

export function randomInt(rng: Rng, maxExclusive: number): number {
  return Math.floor(rng.next() * maxExclusive);
}

/** Fisher–Yates shuffle; returns a new array. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randomInt(rng, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
