/**
 * Fixed-window rate limiter (in memory). Used for host sign-in attempts and per-socket commands.
 * Limits are configurable defaults (CLAUDE.md: every number is a default).
 */
export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Records one hit; returns false when the key is over its limit in the current window. */
  hit(key: string): boolean {
    const t = this.now();
    const w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      this.windows.set(key, { start: t, count: 1 });
      this.prune(t);
      return true;
    }
    w.count += 1;
    return w.count <= this.limit;
  }

  /** True when the key has no hits left (without recording one). */
  blocked(key: string): boolean {
    const w = this.windows.get(key);
    return !!w && this.now() - w.start < this.windowMs && w.count >= this.limit;
  }

  reset(key: string): void {
    this.windows.delete(key);
  }

  private prune(t: number): void {
    if (this.windows.size < 1000) return;
    for (const [k, w] of this.windows) if (t - w.start >= this.windowMs) this.windows.delete(k);
  }
}
