export interface RateLimiterOptions {
  /** Maximum number of distinct keys tracked before evicting the oldest key. */
  maxKeys?: number;
  /** Minimum interval (ms) between automatic full-map expired-key sweeps. */
  sweepIntervalMs?: number;
}

export const DEFAULT_RATE_LIMITER_MAX_KEYS = 10_000;

/**
 * Sliding-window rate limiter with automatic expired-key pruning and a hard
 * key cap to prevent unbounded memory growth under IP-flood traffic.
 */
export class RateLimiter {
  private readonly windows = new Map<string, number[]>();
  private readonly maxKeys: number;
  private readonly sweepIntervalMs: number;
  private lastSweepMs: number | null = null;

  constructor(
    private readonly windowMs: number = 60_000,
    private readonly defaultLimit: number = 30,
    options: RateLimiterOptions = {}
  ) {
    this.maxKeys = Math.max(1, options.maxKeys ?? DEFAULT_RATE_LIMITER_MAX_KEYS);
    this.sweepIntervalMs = Math.max(1, options.sweepIntervalMs ?? windowMs);
  }

  public get size(): number {
    return this.windows.size;
  }

  public isAllowed(
    key: string,
    limit = this.defaultLimit,
    nowMs = Date.now()
  ): boolean {
    if (this.lastSweepMs === null) {
      this.lastSweepMs = nowMs;
    } else if (nowMs - this.lastSweepMs >= this.sweepIntervalMs) {
      this.prune(nowMs);
    }

    const cutoff = nowMs - this.windowMs;
    const existing = this.windows.get(key);
    const active = existing ? existing.filter((t) => t > cutoff) : [];

    if (active.length >= limit) {
      if (active.length === 0) {
        this.windows.delete(key);
      } else {
        // Re-insert to maintain recency ordering for O(1) eviction
        this.windows.delete(key);
        this.windows.set(key, active);
      }
      return false;
    }

    if (!existing && this.windows.size >= this.maxKeys) {
      if (nowMs - this.lastSweepMs >= Math.min(this.sweepIntervalMs, 1_000)) {
        this.prune(nowMs);
      }
      while (this.windows.size >= this.maxKeys) {
        const oldestKey = this.windows.keys().next().value;
        if (oldestKey === undefined) break;
        this.windows.delete(oldestKey);
      }
    }

    active.push(nowMs);
    if (existing) {
      this.windows.delete(key);
    }
    this.windows.set(key, active);
    return true;
  }

  /** Removes expired timestamps and deletes keys with no remaining entries. */
  public prune(nowMs = Date.now()): number {
    const cutoff = nowMs - this.windowMs;
    let removedKeys = 0;

    for (const [key, timestamps] of this.windows) {
      const active = timestamps.filter((t) => t > cutoff);
      if (active.length === 0) {
        this.windows.delete(key);
        removedKeys++;
      } else if (active.length !== timestamps.length) {
        this.windows.set(key, active);
      }
    }

    this.lastSweepMs = nowMs;
    return removedKeys;
  }

  public reset(): void {
    this.windows.clear();
    this.lastSweepMs = null;
  }
}
