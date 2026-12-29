import type pg from 'pg';

type NodeSqliteModule = {
  DatabaseSync: new (path: string) => {
    readonly isTransaction?: boolean;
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
  globalXp: number;
  talentRanks: Record<string, number>;
}

export type PublicAccountProfile = AccountProfile;

export function toPublicProfile(account: AccountProfile): PublicAccountProfile {
  return {
    ...account,
    ownedCosmetics: [...account.ownedCosmetics],
    activeBoosts: [...account.activeBoosts],
    talentRanks: { ...(account.talentRanks ?? {}) },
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
  globalXp?: number;
}

export interface GuestRewardDelta {
  guestTokenHash: string;
  bossTokens: number;
  seasonXp: number;
}

export interface BatchRewardParams {
  /** Optional idempotency key persisted inside the DB transaction so retries never double-credit. */
  batchId?: string;
  users: UserRewardDelta[];
  guests: GuestRewardDelta[];
  seasonId: string;
  nowMs: number;
}

export interface ResolvedPostgresUrlConfig {
  /** Runtime connection URL (DATABASE_URL ?? DIRECT_URL, pooler-compatible). */
  connectionUrl: string;
  /** Session-mode / direct connection URL for DDL & migrations (DIRECT_URL ?? DATABASE_URL). */
  directUrl: string;
  isTransactionPooler: boolean;
  isSupabaseHost: boolean;
}

export type AuthDatabaseTarget =
  | { kind: 'memory' }
  | { kind: 'sqlite'; db: SqliteDatabaseSync }
  | {
      kind: 'postgres';
      pool?: pg.Pool;
      postgresConfig?: ResolvedPostgresUrlConfig;
    };

export interface IStorageTransaction {
  createAccount(profile: AccountProfile): Promise<AccountProfile>;
  getAccountById(id: string): Promise<AccountProfile | null>;
  getAccountByUsername(username: string): Promise<AccountProfile | null>;
  updateAccount(profile: AccountProfile): Promise<void>;
  getSeasonProgress(userId: string, seasonId: string): Promise<SeasonProgress>;
  saveSeasonProgress(progress: SeasonProgress): Promise<void>;
  getGuestProgress(guestTokenHash: string): Promise<GuestProgress | null>;
  upsertGuestProgress(progress: GuestProgress): Promise<void>;
  deleteExpiredGuests(olderThanMs: number): Promise<number>;
  hasProcessedPaymentEvent(eventId: string): Promise<boolean>;
  /**
   * Records a processed payment event idempotently.
   * Returns `true` when newly inserted, `false` when `eventId` already existed.
   */
  recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): Promise<boolean>;
  /**
   * Atomically applies a boss-kill reward batch.
   * When `params.batchId` is provided, duplicate retries return `false` without re-applying deltas.
   */
  grantBossKillRewardsBatch(params: BatchRewardParams): Promise<boolean>;
}

export interface IStorageRepository extends IStorageTransaction {
  init(): Promise<void>;
  flush(): Promise<void>;
  transaction<T>(fn: (tx: IStorageTransaction) => Promise<T>): Promise<T>;
  getAuthDatabaseTarget(): AuthDatabaseTarget;
  close(): Promise<void>;
}
