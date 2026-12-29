import { AsyncLocalStorage } from 'node:async_hooks';
import {
  AsyncMutex,
  cloneAccount,
  cloneGuestProgress,
  cloneSeasonProgress,
  defaultSeasonProgress,
  normalizeGuestCutoff,
} from './mappers.js';
import type {
  AccountProfile,
  AuthDatabaseTarget,
  BatchRewardParams,
  GuestProgress,
  IStorageRepository,
  IStorageTransaction,
  ProcessedPaymentEvent,
  SeasonProgress,
} from './types.js';

const MISSING = Symbol('MISSING');

interface InMemoryUndoLog {
  accounts: Map<string, AccountProfile | typeof MISSING>;
  seasons: Map<string, SeasonProgress | typeof MISSING>;
  guests: Map<string, GuestProgress | typeof MISSING>;
  payments: Map<string, ProcessedPaymentEvent | typeof MISSING>;
  rewardBatches: Map<string, boolean>;
}

function assertNonNegative(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Constraint violation: ${name} must be >= 0 (got ${value}).`);
  }
}

export class InMemoryStorageRepository implements IStorageRepository {
  private readonly accounts = new Map<string, AccountProfile>();
  private readonly usernameIndex = new Map<string, string>();
  private readonly seasonProgress = new Map<string, SeasonProgress>();
  private readonly guestProgress = new Map<string, GuestProgress>();
  private readonly paymentEvents = new Map<string, ProcessedPaymentEvent>();
  private readonly processedRewardBatches = new Set<string>();
  private readonly mutex = new AsyncMutex();
  private readonly txContext = new AsyncLocalStorage<boolean>();

  public async init(): Promise<void> {}

  public async flush(): Promise<void> {}

  public getAuthDatabaseTarget(): AuthDatabaseTarget {
    return { kind: 'memory' };
  }

  private assertNotInActiveTx(methodName: string): void {
    if (this.txContext.getStore()) {
      throw new Error(
        `InMemoryStorageRepository.${methodName}() called directly inside an active transaction; use the tx parameter instead.`
      );
    }
  }

  private saveAccountUndo(undo: InMemoryUndoLog | null, id: string): void {
    if (!undo || undo.accounts.has(id)) return;
    const existing = this.accounts.get(id);
    undo.accounts.set(id, existing ? cloneAccount(existing) : MISSING);
  }

  private saveSeasonUndo(undo: InMemoryUndoLog | null, key: string): void {
    if (!undo || undo.seasons.has(key)) return;
    const existing = this.seasonProgress.get(key);
    undo.seasons.set(key, existing ? cloneSeasonProgress(existing) : MISSING);
  }

  private saveGuestUndo(undo: InMemoryUndoLog | null, hash: string): void {
    if (!undo || undo.guests.has(hash)) return;
    const existing = this.guestProgress.get(hash);
    undo.guests.set(hash, existing ? cloneGuestProgress(existing) : MISSING);
  }

  private savePaymentUndo(undo: InMemoryUndoLog | null, eventId: string): void {
    if (!undo || undo.payments.has(eventId)) return;
    const existing = this.paymentEvents.get(eventId);
    undo.payments.set(eventId, existing ? { ...existing } : MISSING);
  }

  private saveRewardBatchUndo(
    undo: InMemoryUndoLog | null,
    batchId: string
  ): void {
    if (!undo || undo.rewardBatches.has(batchId)) return;
    undo.rewardBatches.set(batchId, this.processedRewardBatches.has(batchId));
  }

  private rollback(undo: InMemoryUndoLog): void {
    // Two-pass account restore so usernameIndex stays accurate even on username swaps
    for (const [id, prev] of undo.accounts.entries()) {
      const current = this.accounts.get(id);
      if (current) {
        const currentLower = current.username.toLowerCase();
        if (this.usernameIndex.get(currentLower) === id) {
          this.usernameIndex.delete(currentLower);
        }
      }
      if (prev === MISSING) {
        this.accounts.delete(id);
      } else {
        this.accounts.set(id, prev);
      }
    }
    for (const [id, prev] of undo.accounts.entries()) {
      if (prev !== MISSING) {
        this.usernameIndex.set(prev.username.toLowerCase(), id);
      }
    }

    for (const [key, prev] of undo.seasons.entries()) {
      if (prev === MISSING) {
        this.seasonProgress.delete(key);
      } else {
        this.seasonProgress.set(key, prev);
      }
    }

    for (const [hash, prev] of undo.guests.entries()) {
      if (prev === MISSING) {
        this.guestProgress.delete(hash);
      } else {
        this.guestProgress.set(hash, prev);
      }
    }

    for (const [eventId, prev] of undo.payments.entries()) {
      if (prev === MISSING) {
        this.paymentEvents.delete(eventId);
      } else {
        this.paymentEvents.set(eventId, prev);
      }
    }

    for (const [batchId, existed] of undo.rewardBatches.entries()) {
      if (existed) {
        this.processedRewardBatches.add(batchId);
      } else {
        this.processedRewardBatches.delete(batchId);
      }
    }
  }

  private createTxView(undo: InMemoryUndoLog | null): IStorageTransaction {
    return {
      createAccount: async (profile) => this.createAccountRaw(profile, undo),
      getAccountById: async (id) => this.getAccountByIdRaw(id),
      getAccountByUsername: async (username) =>
        this.getAccountByUsernameRaw(username),
      updateAccount: async (profile) => this.updateAccountRaw(profile, undo),
      getSeasonProgress: async (userId, seasonId) =>
        this.getSeasonProgressRaw(userId, seasonId),
      saveSeasonProgress: async (progress) =>
        this.saveSeasonProgressRaw(progress, undo),
      getGuestProgress: async (guestTokenHash) =>
        this.getGuestProgressRaw(guestTokenHash),
      upsertGuestProgress: async (progress) =>
        this.upsertGuestProgressRaw(progress, undo),
      deleteExpiredGuests: async (olderThanMs) =>
        this.deleteExpiredGuestsRaw(olderThanMs, undo),
      hasProcessedPaymentEvent: async (eventId) =>
        this.paymentEvents.has(eventId),
      recordProcessedPaymentEvent: async (
        eventId,
        userId,
        gemsAdded,
        createdAt
      ) =>
        this.recordProcessedPaymentEventRaw(
          eventId,
          userId,
          gemsAdded,
          createdAt,
          undo
        ),
      grantBossKillRewardsBatch: async (params) =>
        this.grantBossKillRewardsBatchRaw(params, undo),
    };
  }

  public async transaction<T>(
    fn: (tx: IStorageTransaction) => Promise<T>
  ): Promise<T> {
    this.assertNotInActiveTx('transaction');
    return this.mutex.runExclusive(async () => {
      const undo: InMemoryUndoLog = {
        accounts: new Map(),
        seasons: new Map(),
        guests: new Map(),
        payments: new Map(),
        rewardBatches: new Map(),
      };
      const tx = this.createTxView(undo);
      try {
        return await this.txContext.run(true, () => fn(tx));
      } catch (err) {
        this.rollback(undo);
        throw err;
      }
    });
  }

  private createAccountRaw(
    profile: AccountProfile,
    undo: InMemoryUndoLog | null
  ): AccountProfile {
    assertNonNegative('boss_tokens', profile.bossTokens);
    assertNonNegative('premium_gems', profile.premiumGems);
    assertNonNegative('total_boss_kills', profile.totalBossKills);
    assertNonNegative('global_xp', profile.globalXp ?? 0);

    if (this.accounts.has(profile.id)) {
      throw new Error(`Account with id '${profile.id}' already exists.`);
    }

    const lower = profile.username.toLowerCase();
    if (this.usernameIndex.has(lower)) {
      throw new Error(
        `Account with username '${profile.username}' already exists.`
      );
    }

    this.saveAccountUndo(undo, profile.id);
    const cloned = cloneAccount(profile);
    this.accounts.set(cloned.id, cloned);
    this.usernameIndex.set(lower, cloned.id);
    return cloneAccount(cloned);
  }

  private getAccountByIdRaw(id: string): AccountProfile | null {
    const acc = this.accounts.get(id);
    return acc ? cloneAccount(acc) : null;
  }

  private getAccountByUsernameRaw(username: string): AccountProfile | null {
    const id = this.usernameIndex.get(username.toLowerCase());
    if (!id) return null;
    const acc = this.accounts.get(id);
    return acc ? cloneAccount(acc) : null;
  }

  private updateAccountRaw(
    profile: AccountProfile,
    undo: InMemoryUndoLog | null
  ): void {
    assertNonNegative('boss_tokens', profile.bossTokens);
    assertNonNegative('premium_gems', profile.premiumGems);
    assertNonNegative('total_boss_kills', profile.totalBossKills);
    assertNonNegative('global_xp', profile.globalXp ?? 0);

    const existing = this.accounts.get(profile.id);
    if (!existing) {
      throw new Error(`Account ${profile.id} not found.`);
    }

    const oldLower = existing.username.toLowerCase();
    const newLower = profile.username.toLowerCase();
    if (newLower !== oldLower) {
      const ownerId = this.usernameIndex.get(newLower);
      if (ownerId && ownerId !== profile.id) {
        throw new Error(
          `Account with username '${profile.username}' already exists.`
        );
      }
    }

    this.saveAccountUndo(undo, profile.id);
    if (newLower !== oldLower) {
      if (this.usernameIndex.get(oldLower) === profile.id) {
        this.usernameIndex.delete(oldLower);
      }
      this.usernameIndex.set(newLower, profile.id);
    }
    this.accounts.set(profile.id, cloneAccount(profile));
  }

  private getSeasonProgressRaw(
    userId: string,
    seasonId: string
  ): SeasonProgress {
    const key = `${userId}:${seasonId}`;
    const sp = this.seasonProgress.get(key);
    return sp ? cloneSeasonProgress(sp) : defaultSeasonProgress(userId, seasonId);
  }

  private saveSeasonProgressRaw(
    progress: SeasonProgress,
    undo: InMemoryUndoLog | null
  ): void {
    assertNonNegative('season_xp', progress.seasonXp);
    if (!this.accounts.has(progress.userId)) {
      throw new Error(
        `Foreign key violation: account '${progress.userId}' does not exist.`
      );
    }
    const key = `${progress.userId}:${progress.seasonId}`;
    this.saveSeasonUndo(undo, key);
    this.seasonProgress.set(key, cloneSeasonProgress(progress));
  }

  private getGuestProgressRaw(guestTokenHash: string): GuestProgress | null {
    const gp = this.guestProgress.get(guestTokenHash);
    return gp ? cloneGuestProgress(gp) : null;
  }

  private upsertGuestProgressRaw(
    progress: GuestProgress,
    undo: InMemoryUndoLog | null
  ): void {
    assertNonNegative('boss_tokens', progress.bossTokens);
    assertNonNegative('season_xp', progress.seasonXp);
    if (
      progress.claimedByUserId !== null &&
      !this.accounts.has(progress.claimedByUserId)
    ) {
      throw new Error(
        `Foreign key violation: account '${progress.claimedByUserId}' does not exist.`
      );
    }
    this.saveGuestUndo(undo, progress.guestTokenHash);
    this.guestProgress.set(
      progress.guestTokenHash,
      cloneGuestProgress(progress)
    );
  }

  private deleteExpiredGuestsRaw(
    olderThanMs: number,
    undo: InMemoryUndoLog | null
  ): number {
    const cutoff = normalizeGuestCutoff(olderThanMs);
    let count = 0;
    for (const [hash, gp] of Array.from(this.guestProgress.entries())) {
      if (gp.lastSeenAt < cutoff) {
        this.saveGuestUndo(undo, hash);
        this.guestProgress.delete(hash);
        count++;
      }
    }
    return count;
  }

  private recordProcessedPaymentEventRaw(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number,
    undo: InMemoryUndoLog | null
  ): boolean {
    if (!Number.isFinite(gemsAdded) || gemsAdded <= 0) {
      throw new Error(
        `Constraint violation: gems_added must be > 0 (got ${gemsAdded}).`
      );
    }
    if (!this.accounts.has(userId)) {
      throw new Error(
        `Foreign key violation: account '${userId}' does not exist.`
      );
    }
    if (this.paymentEvents.has(eventId)) return false;
    this.savePaymentUndo(undo, eventId);
    this.paymentEvents.set(eventId, {
      eventId,
      userId,
      gemsAdded,
      createdAt,
    });
    return true;
  }

  private grantBossKillRewardsBatchRaw(
    params: BatchRewardParams,
    undo: InMemoryUndoLog | null
  ): boolean {
    if (params.users.length === 0 && params.guests.length === 0) {
      return false;
    }

    if (params.batchId) {
      if (this.processedRewardBatches.has(params.batchId)) {
        return false;
      }
      this.saveRewardBatchUndo(undo, params.batchId);
      this.processedRewardBatches.add(params.batchId);
    }

    for (const u of params.users) {
      const acc = this.accounts.get(u.userId);
      if (!acc) continue;
      const gxp = u.globalXp ?? 0;
      assertNonNegative('boss_tokens', acc.bossTokens + u.bossTokens);
      assertNonNegative('total_boss_kills', acc.totalBossKills + u.bossKills);
      assertNonNegative('global_xp', (acc.globalXp ?? 0) + gxp);

      this.saveAccountUndo(undo, u.userId);
      acc.bossTokens += u.bossTokens;
      acc.totalBossKills += u.bossKills;
      acc.globalXp = (acc.globalXp ?? 0) + gxp;

      if (u.seasonXp > 0) {
        const key = `${u.userId}:${params.seasonId}`;
        this.saveSeasonUndo(undo, key);
        const existingSp = this.seasonProgress.get(key);
        if (existingSp) {
          existingSp.seasonXp += u.seasonXp;
        } else {
          this.seasonProgress.set(key, {
            userId: u.userId,
            seasonId: params.seasonId,
            seasonXp: u.seasonXp,
            hasPremiumPass: false,
            claimedPassTiers: [],
          });
        }
      }
    }

    for (const g of params.guests) {
      const existingGuest = this.guestProgress.get(g.guestTokenHash);
      if (!existingGuest) {
        assertNonNegative('boss_tokens', g.bossTokens);
        assertNonNegative('season_xp', g.seasonXp);
        this.saveGuestUndo(undo, g.guestTokenHash);
        this.guestProgress.set(g.guestTokenHash, {
          guestTokenHash: g.guestTokenHash,
          bossTokens: g.bossTokens,
          seasonXp: g.seasonXp,
          lastSeenAt: params.nowMs,
          claimedByUserId: null,
        });
      } else if (!existingGuest.claimedByUserId) {
        assertNonNegative('boss_tokens', existingGuest.bossTokens + g.bossTokens);
        assertNonNegative('season_xp', existingGuest.seasonXp + g.seasonXp);
        this.saveGuestUndo(undo, g.guestTokenHash);
        existingGuest.bossTokens += g.bossTokens;
        existingGuest.seasonXp += g.seasonXp;
        existingGuest.lastSeenAt = Math.max(
          existingGuest.lastSeenAt,
          params.nowMs
        );
      }
    }

    return true;
  }

  public async createAccount(profile: AccountProfile): Promise<AccountProfile> {
    this.assertNotInActiveTx('createAccount');
    return this.mutex.runExclusive(() => this.createAccountRaw(profile, null));
  }

  public async getAccountById(id: string): Promise<AccountProfile | null> {
    this.assertNotInActiveTx('getAccountById');
    return this.mutex.runExclusive(() => this.getAccountByIdRaw(id));
  }

  public async getAccountByUsername(
    username: string
  ): Promise<AccountProfile | null> {
    this.assertNotInActiveTx('getAccountByUsername');
    return this.mutex.runExclusive(() => this.getAccountByUsernameRaw(username));
  }

  public async updateAccount(profile: AccountProfile): Promise<void> {
    this.assertNotInActiveTx('updateAccount');
    return this.mutex.runExclusive(() => this.updateAccountRaw(profile, null));
  }

  public async getSeasonProgress(
    userId: string,
    seasonId: string
  ): Promise<SeasonProgress> {
    this.assertNotInActiveTx('getSeasonProgress');
    return this.mutex.runExclusive(() =>
      this.getSeasonProgressRaw(userId, seasonId)
    );
  }

  public async saveSeasonProgress(progress: SeasonProgress): Promise<void> {
    this.assertNotInActiveTx('saveSeasonProgress');
    return this.mutex.runExclusive(() =>
      this.saveSeasonProgressRaw(progress, null)
    );
  }

  public async getGuestProgress(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    this.assertNotInActiveTx('getGuestProgress');
    return this.mutex.runExclusive(() =>
      this.getGuestProgressRaw(guestTokenHash)
    );
  }

  public async upsertGuestProgress(progress: GuestProgress): Promise<void> {
    this.assertNotInActiveTx('upsertGuestProgress');
    return this.mutex.runExclusive(() =>
      this.upsertGuestProgressRaw(progress, null)
    );
  }

  public async deleteExpiredGuests(olderThanMs: number): Promise<number> {
    this.assertNotInActiveTx('deleteExpiredGuests');
    return this.mutex.runExclusive(() =>
      this.deleteExpiredGuestsRaw(olderThanMs, null)
    );
  }

  public async hasProcessedPaymentEvent(eventId: string): Promise<boolean> {
    this.assertNotInActiveTx('hasProcessedPaymentEvent');
    return this.mutex.runExclusive(() => this.paymentEvents.has(eventId));
  }

  public async recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): Promise<boolean> {
    this.assertNotInActiveTx('recordProcessedPaymentEvent');
    return this.mutex.runExclusive(() =>
      this.recordProcessedPaymentEventRaw(
        eventId,
        userId,
        gemsAdded,
        createdAt,
        null
      )
    );
  }

  public async grantBossKillRewardsBatch(
    params: BatchRewardParams
  ): Promise<boolean> {
    this.assertNotInActiveTx('grantBossKillRewardsBatch');
    return this.transaction((tx) => tx.grantBossKillRewardsBatch(params));
  }

  public async close(): Promise<void> {
    await this.mutex.runExclusive(() => {
      this.accounts.clear();
      this.usernameIndex.clear();
      this.seasonProgress.clear();
      this.guestProgress.clear();
      this.paymentEvents.clear();
      this.processedRewardBatches.clear();
    });
  }
}
