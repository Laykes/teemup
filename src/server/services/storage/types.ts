import type { createRequire } from 'node:module';

type NodeSqliteModule = {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      run(...params: unknown[]): { changes: number | bigint };
      get(...params: unknown[]): unknown;
      all(...params: unknown[]): unknown[];
    };
    close(): void;
  };
};

// Typed handle matching Node's built-in node:sqlite DatabaseSync
export type SqliteDatabaseSync = InstanceType<NodeSqliteModule['DatabaseSync']>;
export type SqliteStatementSync = ReturnType<SqliteDatabaseSync['prepare']>;
void (undefined as unknown as typeof createRequire);

export interface AccountProfile {
  id: string;
  username: string;
  bossTokens: number;
  premiumGems: number;
  totalBossKills: number;
  ownedCosmetics: string[];
  equippedSkin: string;
  equippedTrail: string;
  activeBoosts: string[];
}

export type PublicAccountProfile = AccountProfile;

export function toPublicProfile(account: AccountProfile): PublicAccountProfile {
  return {
    ...account,
    ownedCosmetics: [...account.ownedCosmetics],
    activeBoosts: [...account.activeBoosts],
  };
}

export interface SeasonProgress {
  userId: string;
  seasonId: string;
  seasonXp: number;
  hasPremiumPass: boolean;
  claimedPassTiers: string[];
}

export interface GuestProgress {
  guestTokenHash: string;
  bossTokens: number;
  seasonXp: number;
  lastSeenAt: number;
  claimedByUserId: string | null;
}

export interface ProcessedPaymentEvent {
  eventId: string;
  userId: string;
  gemsAdded: number;
  createdAt: number;
}

export interface UserRewardDelta {
  userId: string;
  bossTokens: number;
  seasonXp: number;
  bossKills: number;
}

export interface GuestRewardDelta {
  guestTokenHash: string;
  bossTokens: number;
  seasonXp: number;
}

export interface BatchRewardParams {
  users: UserRewardDelta[];
  guests: GuestRewardDelta[];
  seasonId: string;
  nowMs: number;
}

export interface ResolvedPostgresUrlConfig {
  connectionUrl: string;
  isTransactionPooler: boolean;
  isSupabaseHost: boolean;
}

export type AuthDatabaseTarget =
  | { kind: 'memory' }
  | { kind: 'sqlite'; db: SqliteDatabaseSync }
  | { kind: 'postgres'; postgresConfig?: ResolvedPostgresUrlConfig };

export interface IStorageRepository {
  init(): Promise<void>;
  flush(): Promise<void>;
  transaction<T>(fn: () => T): T;
  createAccount(profile: AccountProfile): AccountProfile;
  getAccountById(id: string): AccountProfile | null;
  getAccountByUsername(username: string): AccountProfile | null;
  updateAccount(profile: AccountProfile): void;
  getSeasonProgress(userId: string, seasonId: string): SeasonProgress;
  saveSeasonProgress(progress: SeasonProgress): void;
  getGuestProgress(guestTokenHash: string): GuestProgress | null;
  upsertGuestProgress(progress: GuestProgress): void;
  deleteExpiredGuests(olderThanMs: number): number;
  hasProcessedPaymentEvent(eventId: string): boolean;
  recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void;
  grantBossKillRewardsBatch(params: BatchRewardParams): void;
  refreshAccountByUsername(
    username: string,
    seasonId?: string
  ): Promise<AccountProfile | null>;
  refreshAccountById(
    userId: string,
    seasonId?: string
  ): Promise<AccountProfile | null>;
  refreshGuest(guestTokenHash: string): Promise<GuestProgress | null>;
  getAuthDatabaseTarget(): AuthDatabaseTarget;
  close(): void | Promise<void>;
}

export interface PersistenceSnapshot {
  accounts: AccountProfile[];
  seasonProgress: SeasonProgress[];
  guestProgress: GuestProgress[];
  paymentEvents: ProcessedPaymentEvent[];
}

export interface RewardFallbackReader {
  getAccountById(userId: string): AccountProfile | null;
  getSeasonProgress(userId: string, seasonId: string): SeasonProgress;
  getGuestProgress(guestTokenHash: string): GuestProgress | null;
}

export interface IPersistencePort {
  init(): Promise<void> | void;
  loadAll(): Promise<PersistenceSnapshot> | PersistenceSnapshot;
  loadAccountById(
    userId: string
  ): Promise<AccountProfile | null> | AccountProfile | null;
  loadAccountByUsername(
    username: string
  ): Promise<AccountProfile | null> | AccountProfile | null;
  loadSeasonProgress(
    userId: string,
    seasonId: string
  ): Promise<SeasonProgress | null> | SeasonProgress | null;
  loadGuestProgress(
    guestTokenHash: string
  ): Promise<GuestProgress | null> | GuestProgress | null;
  upsertAccount(profile: AccountProfile): Promise<void> | void;
  saveSeasonProgress(progress: SeasonProgress): Promise<void> | void;
  upsertGuestProgress(progress: GuestProgress): Promise<void> | void;
  deleteExpiredGuests(cutoffMs: number): Promise<void> | void;
  recordPaymentEvent(event: ProcessedPaymentEvent): Promise<void> | void;
  applyRewardBatch(
    params: BatchRewardParams,
    fallbackReader?: RewardFallbackReader
  ): Promise<void> | void;
  getAuthDatabaseTarget(): AuthDatabaseTarget;
  close(): Promise<void> | void;
}
