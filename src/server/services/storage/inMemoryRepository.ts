import { cloneDeep, normalizeGuestCutoff } from './mappers.js';
import type {
  AccountProfile,
  AuthDatabaseTarget,
  BatchRewardParams,
  GuestProgress,
  IStorageRepository,
  PersistenceSnapshot,
  ProcessedPaymentEvent,
  SeasonProgress,
} from './types.js';

export class InMemoryStorageRepository implements IStorageRepository {
  private accounts = new Map<string, AccountProfile>();
  private seasonProgress = new Map<string, SeasonProgress>();
  private guestProgress = new Map<string, GuestProgress>();
  private paymentEvents = new Map<string, ProcessedPaymentEvent>();

  public async init(): Promise<void> {}

  public async flush(): Promise<void> {}

  public async refreshAccountByUsername(
    username: string
  ): Promise<AccountProfile | null> {
    return this.getAccountByUsername(username);
  }

  public async refreshAccountById(
    userId: string
  ): Promise<AccountProfile | null> {
    return this.getAccountById(userId);
  }

  public async refreshGuest(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    return this.getGuestProgress(guestTokenHash);
  }

  public getAuthDatabaseTarget(): AuthDatabaseTarget {
    return { kind: 'memory' };
  }

  public loadSnapshot(snapshot: PersistenceSnapshot): void {
    for (const acc of snapshot.accounts) {
      this.putAccountSnapshot(acc);
    }
    for (const sp of snapshot.seasonProgress) {
      this.saveSeasonProgress(sp);
    }
    for (const gp of snapshot.guestProgress) {
      this.upsertGuestProgress(gp);
    }
    for (const pe of snapshot.paymentEvents) {
      this.recordProcessedPaymentEvent(
        pe.eventId,
        pe.userId,
        pe.gemsAdded,
        pe.createdAt
      );
    }
  }

  public transaction<T>(fn: () => T): T {
    const snapAccounts = new Map(
      Array.from(this.accounts.entries()).map(([k, v]) => [k, cloneDeep(v)])
    );
    const snapSeason = new Map(
      Array.from(this.seasonProgress.entries()).map(([k, v]) => [
        k,
        cloneDeep(v),
      ])
    );
    const snapGuest = new Map(
      Array.from(this.guestProgress.entries()).map(([k, v]) => [
        k,
        cloneDeep(v),
      ])
    );
    const snapPayment = new Map(
      Array.from(this.paymentEvents.entries()).map(([k, v]) => [
        k,
        cloneDeep(v),
      ])
    );

    try {
      return fn();
    } catch (err) {
      this.accounts = snapAccounts;
      this.seasonProgress = snapSeason;
      this.guestProgress = snapGuest;
      this.paymentEvents = snapPayment;
      throw err;
    }
  }

  public putAccountSnapshot(profile: AccountProfile): void {
    this.accounts.set(profile.id, cloneDeep(profile));
  }

  public createAccount(profile: AccountProfile): AccountProfile {
    const existing = this.getAccountByUsername(profile.username);
    if (existing) {
      throw new Error(
        `Account with username '${profile.username}' already exists.`
      );
    }
    const cloned = cloneDeep(profile);
    this.accounts.set(cloned.id, cloned);
    return cloneDeep(cloned);
  }

  public getAccountById(id: string): AccountProfile | null {
    const acc = this.accounts.get(id);
    return acc ? cloneDeep(acc) : null;
  }

  public getAccountByUsername(username: string): AccountProfile | null {
    const lower = username.toLowerCase();
    for (const acc of this.accounts.values()) {
      if (acc.username.toLowerCase() === lower) {
        return cloneDeep(acc);
      }
    }
    return null;
  }

  public updateAccount(profile: AccountProfile): void {
    if (!this.accounts.has(profile.id)) {
      throw new Error(`Account ${profile.id} not found.`);
    }
    this.accounts.set(profile.id, cloneDeep(profile));
  }

  public getSeasonProgress(userId: string, seasonId: string): SeasonProgress {
    const key = `${userId}:${seasonId}`;
    const sp = this.seasonProgress.get(key);
    if (sp) {
      return cloneDeep(sp);
    }
    return {
      userId,
      seasonId,
      seasonXp: 0,
      hasPremiumPass: false,
      claimedPassTiers: [],
    };
  }

  public saveSeasonProgress(progress: SeasonProgress): void {
    const key = `${progress.userId}:${progress.seasonId}`;
    this.seasonProgress.set(key, cloneDeep(progress));
  }

  public getGuestProgress(guestTokenHash: string): GuestProgress | null {
    const gp = this.guestProgress.get(guestTokenHash);
    return gp ? cloneDeep(gp) : null;
  }

  public upsertGuestProgress(progress: GuestProgress): void {
    this.guestProgress.set(progress.guestTokenHash, cloneDeep(progress));
  }

  public deleteExpiredGuests(olderThanMs: number): number {
    const cutoff = normalizeGuestCutoff(olderThanMs);
    let count = 0;
    for (const [hash, gp] of Array.from(this.guestProgress.entries())) {
      if (gp.lastSeenAt < cutoff) {
        this.guestProgress.delete(hash);
        count++;
      }
    }
    return count;
  }

  public hasProcessedPaymentEvent(eventId: string): boolean {
    return this.paymentEvents.has(eventId);
  }

  public recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void {
    if (this.paymentEvents.has(eventId)) return;
    this.paymentEvents.set(eventId, {
      eventId,
      userId,
      gemsAdded,
      createdAt,
    });
  }

  public grantBossKillRewardsBatch(params: BatchRewardParams): void {
    this.transaction(() => {
      for (const u of params.users) {
        const acc = this.accounts.get(u.userId);
        if (!acc) continue;
        acc.bossTokens += u.bossTokens;
        acc.totalBossKills += u.bossKills;

        const key = `${u.userId}:${params.seasonId}`;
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

      for (const g of params.guests) {
        const existingGuest = this.guestProgress.get(g.guestTokenHash);
        if (!existingGuest) {
          this.guestProgress.set(g.guestTokenHash, {
            guestTokenHash: g.guestTokenHash,
            bossTokens: g.bossTokens,
            seasonXp: g.seasonXp,
            lastSeenAt: params.nowMs,
            claimedByUserId: null,
          });
        } else if (!existingGuest.claimedByUserId) {
          existingGuest.bossTokens += g.bossTokens;
          existingGuest.seasonXp += g.seasonXp;
          existingGuest.lastSeenAt = Math.max(
            existingGuest.lastSeenAt,
            params.nowMs
          );
        }
      }
    });
  }

  public close(): void {
    this.accounts.clear();
    this.seasonProgress.clear();
    this.guestProgress.clear();
    this.paymentEvents.clear();
  }
}
