import { cloneDeep } from './mappers.js';
import type {
  BatchRewardParams,
  GuestRewardDelta,
  UserRewardDelta,
} from './types.js';

export function mergeBatchRewardParams(
  batches: BatchRewardParams[]
): BatchRewardParams[] {
  if (batches.length <= 1) return batches;

  const bySeason = new Map<
    string,
    {
      users: Map<string, UserRewardDelta>;
      guests: Map<string, GuestRewardDelta>;
      nowMs: number;
    }
  >();

  for (const batch of batches) {
    let group = bySeason.get(batch.seasonId);
    if (!group) {
      group = {
        users: new Map(),
        guests: new Map(),
        nowMs: batch.nowMs,
      };
      bySeason.set(batch.seasonId, group);
    } else if (batch.nowMs > group.nowMs) {
      group.nowMs = batch.nowMs;
    }

    for (const u of batch.users) {
      const existing = group.users.get(u.userId);
      if (existing) {
        existing.bossTokens += u.bossTokens;
        existing.seasonXp += u.seasonXp;
        existing.bossKills += u.bossKills;
      } else {
        group.users.set(u.userId, { ...u });
      }
    }

    for (const g of batch.guests) {
      const existing = group.guests.get(g.guestTokenHash);
      if (existing) {
        existing.bossTokens += g.bossTokens;
        existing.seasonXp += g.seasonXp;
      } else {
        group.guests.set(g.guestTokenHash, { ...g });
      }
    }
  }

  const merged: BatchRewardParams[] = [];
  for (const [seasonId, group] of bySeason.entries()) {
    merged.push({
      seasonId,
      nowMs: group.nowMs,
      users: Array.from(group.users.values()),
      guests: Array.from(group.guests.values()),
    });
  }
  return merged;
}

export interface WriteBehindQueueOptions {
  maxRetries?: number;
  retryBaseDelayMs?: number;
  onError?: (err: unknown) => void;
}

type QueuedEntry =
  | { kind: 'task'; execute: () => void | Promise<void> }
  | {
      kind: 'reward_batch';
      batch: BatchRewardParams;
      executor: (batch: BatchRewardParams) => void | Promise<void>;
    };

export class WriteBehindQueue {
  private queue: QueuedEntry[] = [];
  private flushing: Promise<void> | null = null;
  private scheduled = false;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly onError?: (err: unknown) => void;

  constructor(options: WriteBehindQueueOptions = {}) {
    this.maxRetries = options.maxRetries ?? 3;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 15;
    this.onError = options.onError;
  }

  public get pendingCount(): number {
    return this.queue.length + (this.flushing ? 1 : 0);
  }

  public enqueue(execute: () => void | Promise<void>): void {
    this.queue.push({ kind: 'task', execute });
    this.scheduleFlush();
  }

  public enqueueRewardBatch(
    batch: BatchRewardParams,
    executor: (mergedBatch: BatchRewardParams) => void | Promise<void>
  ): void {
    if (batch.users.length === 0 && batch.guests.length === 0) return;

    const last = this.queue[this.queue.length - 1];
    if (
      last &&
      last.kind === 'reward_batch' &&
      last.batch.seasonId === batch.seasonId &&
      last.executor === executor
    ) {
      const [merged] = mergeBatchRewardParams([last.batch, batch]);
      last.batch = merged;
    } else {
      this.queue.push({
        kind: 'reward_batch',
        batch: cloneDeep(batch),
        executor,
      });
    }
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.scheduled || this.flushing) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      void this.processQueue();
    });
  }

  private async processQueue(): Promise<void> {
    if (this.flushing) {
      return this.flushing;
    }

    const run = async () => {
      while (this.queue.length > 0) {
        const entry = this.queue.shift()!;
        if (entry.kind === 'reward_batch') {
          const batchesToMerge: BatchRewardParams[] = [entry.batch];
          while (
            this.queue.length > 0 &&
            this.queue[0].kind === 'reward_batch' &&
            this.queue[0].executor === entry.executor
          ) {
            const next = this.queue.shift() as Extract<
              QueuedEntry,
              { kind: 'reward_batch' }
            >;
            batchesToMerge.push(next.batch);
          }
          const mergedBatches = mergeBatchRewardParams(batchesToMerge);
          for (const merged of mergedBatches) {
            await this.executeWithRetry(() => entry.executor(merged));
          }
        } else {
          await this.executeWithRetry(entry.execute);
        }
      }
    };

    this.flushing = run().finally(() => {
      this.flushing = null;
      if (this.queue.length > 0) {
        this.scheduleFlush();
      }
    });

    return this.flushing;
  }

  private async executeWithRetry(
    fn: () => void | Promise<void>
  ): Promise<void> {
    let attempt = 0;
    while (true) {
      try {
        await fn();
        return;
      } catch (err) {
        attempt++;
        if (attempt > this.maxRetries) {
          if (this.onError) {
            this.onError(err);
          } else {
            console.error('[WriteBehindQueue] Failed after retries:', err);
          }
          return;
        }
        const delayMs = this.retryBaseDelayMs * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  public async flush(): Promise<void> {
    while (this.queue.length > 0 || this.flushing) {
      if (this.flushing) {
        await this.flushing;
      }
      if (this.queue.length > 0) {
        await this.processQueue();
      }
    }
  }
}
