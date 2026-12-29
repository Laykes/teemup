import crypto from 'node:crypto';
import { cloneBatchRewardParams } from './mappers.js';
import type {
  BatchRewardParams,
  GuestRewardDelta,
  UserRewardDelta,
} from './types.js';

export function mergeBatchRewardParams(
  batches: BatchRewardParams[]
): BatchRewardParams[] {
  if (batches.length <= 1) {
    return batches.map(cloneBatchRewardParams);
  }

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
        if (existing.globalXp !== undefined || u.globalXp !== undefined) {
          existing.globalXp = (existing.globalXp ?? 0) + (u.globalXp ?? 0);
        }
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

export interface StampedBatchRewardParams extends BatchRewardParams {
  batchId: string;
}

export interface FailedRewardBatch {
  batch: StampedBatchRewardParams;
  attempts: number;
  lastError: unknown;
  failedAt: number;
}

export interface RewardBatchWriterOptions {
  /** Number of retries after the initial attempt (default: 5). */
  maxRetries?: number;
  /** Initial backoff delay in ms (default: 250). */
  retryBaseDelayMs?: number;
  /** Maximum backoff delay in ms (default: 10_000). */
  retryMaxDelayMs?: number;
  /** Apply +/-25% jitter to retry delays (default: true). */
  retryJitter?: boolean;
  /** Max dead-letter batches retained in memory for inspection / replay (default: 100). */
  maxFailedBatches?: number;
  generateBatchId?: () => string;
  onError?: (err: unknown, failed: FailedRewardBatch) => void;
}

interface QueuedRewardEntry {
  batch: BatchRewardParams;
  explicitBatchId: boolean;
}

export class RewardBatchWriter {
  private readonly queue: QueuedRewardEntry[] = [];
  private readonly failedBatches: FailedRewardBatch[] = [];
  private flushing: Promise<void> | null = null;
  private scheduled = false;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private readonly retryJitter: boolean;
  private readonly maxFailedBatches: number;
  private readonly generateBatchId: () => string;
  private readonly onError?: (err: unknown, failed: FailedRewardBatch) => void;

  constructor(
    private readonly executor: (
      batch: StampedBatchRewardParams
    ) => Promise<boolean | void> | boolean | void,
    options: RewardBatchWriterOptions = {}
  ) {
    this.maxRetries = options.maxRetries ?? 5;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 250;
    this.retryMaxDelayMs = options.retryMaxDelayMs ?? 10_000;
    this.retryJitter = options.retryJitter ?? true;
    this.maxFailedBatches = options.maxFailedBatches ?? 100;
    this.generateBatchId =
      options.generateBatchId ?? (() => crypto.randomUUID());
    this.onError = options.onError;
  }

  public get pendingCount(): number {
    return this.queue.length + (this.flushing ? 1 : 0);
  }

  public get failedCount(): number {
    return this.failedBatches.length;
  }

  public getFailedBatches(): FailedRewardBatch[] {
    return this.failedBatches.map((entry) => ({
      ...entry,
      batch: {
        ...cloneBatchRewardParams(entry.batch),
        batchId: entry.batch.batchId,
      },
    }));
  }

  public enqueue(batch: BatchRewardParams): void {
    if (batch.users.length === 0 && batch.guests.length === 0) return;

    const explicitBatchId = Boolean(batch.batchId);
    const last = this.queue[this.queue.length - 1];
    if (
      !explicitBatchId &&
      last &&
      !last.explicitBatchId &&
      last.batch.seasonId === batch.seasonId
    ) {
      const [merged] = mergeBatchRewardParams([last.batch, batch]);
      last.batch = merged;
    } else {
      this.queue.push({
        batch: cloneBatchRewardParams(batch),
        explicitBatchId,
      });
    }
    this.scheduleFlush();
  }

  public async retryFailedBatches(): Promise<void> {
    if (this.failedBatches.length === 0) return;
    const toRetry = this.failedBatches.splice(0, this.failedBatches.length);
    for (const item of toRetry) {
      this.queue.push({
        batch: cloneBatchRewardParams(item.batch),
        explicitBatchId: true,
      });
    }
    this.scheduleFlush();
    await this.flush();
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
        const first = this.queue.shift()!;
        let batchesToExecute: BatchRewardParams[];

        if (first.explicitBatchId) {
          batchesToExecute = [first.batch];
        } else {
          const coalescable: BatchRewardParams[] = [first.batch];
          while (this.queue.length > 0 && !this.queue[0].explicitBatchId) {
            coalescable.push(this.queue.shift()!.batch);
          }
          batchesToExecute = mergeBatchRewardParams(coalescable);
        }

        for (const batch of batchesToExecute) {
          const stamped: StampedBatchRewardParams = {
            ...batch,
            batchId: batch.batchId ?? this.generateBatchId(),
          };
          await this.executeWithRetry(stamped);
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

  private computeRetryDelayMs(retryAttempt: number): number {
    const raw = Math.min(
      this.retryMaxDelayMs,
      this.retryBaseDelayMs * Math.pow(2, retryAttempt - 1)
    );
    if (!this.retryJitter || raw <= 0) {
      return raw;
    }
    const factor = 0.75 + Math.random() * 0.5;
    return Math.max(1, Math.round(raw * factor));
  }

  private async executeWithRetry(
    batch: StampedBatchRewardParams
  ): Promise<void> {
    let attempts = 0;
    while (true) {
      attempts++;
      try {
        await this.executor(batch);
        return;
      } catch (err) {
        if (attempts > this.maxRetries) {
          const failed: FailedRewardBatch = {
            batch: {
              ...cloneBatchRewardParams(batch),
              batchId: batch.batchId,
            },
            attempts,
            lastError: err,
            failedAt: Date.now(),
          };
          this.failedBatches.push(failed);
          if (this.failedBatches.length > this.maxFailedBatches) {
            this.failedBatches.shift();
          }

          if (this.onError) {
            this.onError(err, failed);
          } else {
            console.error(
              `[RewardBatchWriter] Failed batch ${batch.batchId} after ${attempts} attempts (season=${batch.seasonId}, users=${batch.users.length}, guests=${batch.guests.length}); retained in dead-letter queue:`,
              err
            );
          }
          return;
        }

        const delayMs = this.computeRetryDelayMs(attempts);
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
