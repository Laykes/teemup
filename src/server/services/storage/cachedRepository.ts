import { InMemoryStorageRepository } from './inMemoryRepository.js';
import { cloneDeep, normalizeGuestCutoff } from './mappers.js';
import type {
  AccountProfile,
  AuthDatabaseTarget,
  BatchRewardParams,
  GuestProgress,
  IPersistencePort,
  IStorageRepository,
  SeasonProgress,
} from './types.js';
import {
  WriteBehindQueue,
  type WriteBehindQueueOptions,
} from './writeBehindQueue.js';

export class CachedWriteBehindRepository implements IStorageRepository {
  protected readonly cache = new InMemoryStorageRepository();
  public readonly writeQueue: WriteBehindQueue;
  private txDepth = 0;
  private stagedOps: Array<() => void> = [];
  private initialized = false;

  constructor(
    private readonly port: IPersistencePort,
    queueOptions?: WriteBehindQueueOptions
  ) {
    this.writeQueue = new WriteBehindQueue(queueOptions);
  }

  public getPort(): IPersistencePort {
    return this.port;
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    await this.port.init();
    await this.hydrate();
    this.initialized = true;
  }

  public async hydrate(): Promise<void> {
    const snapshot = await this.port.loadAll();
    this.cache.loadSnapshot(snapshot);
  }

  private enqueueOp(op: () => void | Promise<void>): void {
    if (this.txDepth > 0) {
      this.stagedOps.push(() => this.writeQueue.enqueue(op));
    } else {
      this.writeQueue.enqueue(op);
    }
  }

  private enqueueBatchRewardOp(
    batch: BatchRewardParams,
    executor: (merged: BatchRewardParams) => void | Promise<void>
  ): void {
    if (this.txDepth > 0) {
      const cloned = cloneDeep(batch);
      this.stagedOps.push(() =>
        this.writeQueue.enqueueRewardBatch(cloned, executor)
      );
    } else {
      this.writeQueue.enqueueRewardBatch(batch, executor);
    }
  }

  public transaction<T>(fn: () => T): T {
    const prevStagedLen = this.stagedOps.length;
    this.txDepth++;
    try {
      const result = this.cache.transaction(fn);
      this.txDepth--;
      if (this.txDepth === 0 && this.stagedOps.length > 0) {
        const opsToCommit = this.stagedOps.splice(0, this.stagedOps.length);
        for (const commitOp of opsToCommit) {
          commitOp();
        }
      }
      return result;
    } catch (err) {
      this.txDepth--;
      this.stagedOps.length = prevStagedLen;
      throw err;
    }
  }

  public createAccount(profile: AccountProfile): AccountProfile {
    const created = this.cache.createAccount(profile);
    const snapshot = cloneDeep(created);
    this.enqueueOp(() => this.port.upsertAccount(snapshot));
    return created;
  }

  public getAccountById(id: string): AccountProfile | null {
    return this.cache.getAccountById(id);
  }

  public getAccountByUsername(username: string): AccountProfile | null {
    return this.cache.getAccountByUsername(username);
  }

  public updateAccount(profile: AccountProfile): void {
    this.cache.updateAccount(profile);
    const snapshot = cloneDeep(profile);
    this.enqueueOp(() => this.port.upsertAccount(snapshot));
  }

  public getSeasonProgress(userId: string, seasonId: string): SeasonProgress {
    return this.cache.getSeasonProgress(userId, seasonId);
  }

  public saveSeasonProgress(progress: SeasonProgress): void {
    this.cache.saveSeasonProgress(progress);
    const snapshot = cloneDeep(progress);
    this.enqueueOp(() => this.port.saveSeasonProgress(snapshot));
  }

  public getGuestProgress(guestTokenHash: string): GuestProgress | null {
    return this.cache.getGuestProgress(guestTokenHash);
  }

  public upsertGuestProgress(progress: GuestProgress): void {
    this.cache.upsertGuestProgress(progress);
    const snapshot = cloneDeep(progress);
    this.enqueueOp(() => this.port.upsertGuestProgress(snapshot));
  }

  public deleteExpiredGuests(olderThanMs: number): number {
    const deleted = this.cache.deleteExpiredGuests(olderThanMs);
    const cutoff = normalizeGuestCutoff(olderThanMs);
    this.enqueueOp(() => this.port.deleteExpiredGuests(cutoff));
    return deleted;
  }

  public hasProcessedPaymentEvent(eventId: string): boolean {
    return this.cache.hasProcessedPaymentEvent(eventId);
  }

  public recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void {
    this.cache.recordProcessedPaymentEvent(
      eventId,
      userId,
      gemsAdded,
      createdAt
    );
    this.enqueueOp(() =>
      this.port.recordPaymentEvent({ eventId, userId, gemsAdded, createdAt })
    );
  }

  public grantBossKillRewardsBatch(params: BatchRewardParams): void {
    if (params.users.length === 0 && params.guests.length === 0) return;
    this.cache.grantBossKillRewardsBatch(params);
    this.enqueueBatchRewardOp(params, (merged) =>
      this.port.applyRewardBatch(merged, this.cache)
    );
  }

  public async flush(): Promise<void> {
    await this.writeQueue.flush();
  }

  private async syncAccount(
    loader: () => Promise<AccountProfile | null> | AccountProfile | null,
    seasonId?: string
  ): Promise<AccountProfile | null> {
    await this.flush();
    const acc = await loader();
    if (!acc) return null;

    this.cache.putAccountSnapshot(acc);
    if (seasonId) {
      const sp = await this.port.loadSeasonProgress(acc.id, seasonId);
      if (sp) {
        this.cache.saveSeasonProgress(sp);
      }
    }
    return acc;
  }

  public refreshAccountByUsername(
    username: string,
    seasonId?: string
  ): Promise<AccountProfile | null> {
    return this.syncAccount(
      () => this.port.loadAccountByUsername(username),
      seasonId
    );
  }

  public refreshAccountById(
    userId: string,
    seasonId?: string
  ): Promise<AccountProfile | null> {
    return this.syncAccount(() => this.port.loadAccountById(userId), seasonId);
  }

  public async refreshGuest(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    await this.flush();
    const gp = await this.port.loadGuestProgress(guestTokenHash);
    if (!gp) return null;
    this.cache.upsertGuestProgress(gp);
    return gp;
  }

  public getAuthDatabaseTarget(): AuthDatabaseTarget {
    return this.port.getAuthDatabaseTarget();
  }

  public async close(): Promise<void> {
    await this.flush();
    this.cache.close();
    await this.port.close();
  }
}
