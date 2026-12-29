import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  AsyncMutex,
  cloneAccount,
  defaultSeasonProgress,
  mapAccountRow,
  mapGuestRow,
  mapSeasonRow,
  normalizeGuestCutoff,
} from './mappers.js';
import type {
  AccountProfile,
  AuthDatabaseTarget,
  BatchRewardParams,
  GuestProgress,
  IStorageRepository,
  IStorageTransaction,
  SeasonProgress,
  SqliteDatabaseSync,
  SqliteStatementSync,
} from './types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (path: string) => SqliteDatabaseSync;
};

export class SqliteStorageRepository implements IStorageRepository {
  private readonly db: SqliteDatabaseSync;
  private readonly stmtCache = new Map<string, SqliteStatementSync>();
  private readonly mutex = new AsyncMutex();
  private readonly txContext = new AsyncLocalStorage<boolean>();
  private savepointSeq = 0;
  private closed = false;

  constructor(dbPath: string = 'data/game.db') {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);

    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');

    this.initSchema();
  }

  public async init(): Promise<void> {
    // Schema is initialized synchronously in constructor so the shared DB handle
    // is immediately usable by Better Auth and direct tests.
  }

  public async flush(): Promise<void> {}

  public getSqliteDb(): SqliteDatabaseSync {
    return this.db;
  }

  public getAuthDatabaseTarget(): AuthDatabaseTarget {
    return { kind: 'sqlite', db: this.db };
  }

  private prepare(sql: string): SqliteStatementSync {
    let stmt = this.stmtCache.get(sql);
    if (!stmt) {
      stmt = this.db.prepare(sql);
      this.stmtCache.set(sql, stmt);
    }
    return stmt;
  }

  private assertNotInActiveTx(methodName: string): void {
    if (this.txContext.getStore()) {
      throw new Error(
        `SqliteStorageRepository.${methodName}() called directly inside an active transaction; use the tx parameter instead.`
      );
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL UNIQUE,
        boss_tokens INTEGER NOT NULL DEFAULT 0 CHECK (boss_tokens >= 0),
        premium_gems INTEGER NOT NULL DEFAULT 0 CHECK (premium_gems >= 0),
        total_boss_kills INTEGER NOT NULL DEFAULT 0 CHECK (total_boss_kills >= 0),
        owned_cosmetics TEXT NOT NULL DEFAULT '["default","none"]',
        equipped_skin TEXT NOT NULL DEFAULT 'default',
        equipped_trail TEXT NOT NULL DEFAULT 'none',
        active_boosts TEXT NOT NULL DEFAULT '[]',
        global_xp INTEGER NOT NULL DEFAULT 0 CHECK (global_xp >= 0),
        talent_ranks TEXT NOT NULL DEFAULT '{}'
      );

      CREATE TABLE IF NOT EXISTS season_progress (
        user_id TEXT NOT NULL,
        season_id TEXT NOT NULL,
        season_xp INTEGER NOT NULL DEFAULT 0 CHECK (season_xp >= 0),
        has_premium_pass INTEGER NOT NULL DEFAULT 0 CHECK (has_premium_pass IN (0, 1)),
        claimed_pass_tiers TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (user_id, season_id),
        FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS guest_progress (
        guest_token_hash TEXT PRIMARY KEY,
        boss_tokens INTEGER NOT NULL DEFAULT 0 CHECK (boss_tokens >= 0),
        season_xp INTEGER NOT NULL DEFAULT 0 CHECK (season_xp >= 0),
        last_seen_at INTEGER NOT NULL,
        claimed_by_user_id TEXT DEFAULT NULL,
        FOREIGN KEY (claimed_by_user_id) REFERENCES accounts(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS guest_progress_last_seen_at_idx
        ON guest_progress(last_seen_at);

      CREATE INDEX IF NOT EXISTS guest_progress_claimed_by_user_id_idx
        ON guest_progress(claimed_by_user_id)
        WHERE claimed_by_user_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS payment_events (
        event_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        gems_added INTEGER NOT NULL CHECK (gems_added > 0),
        created_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS payment_events_user_id_idx
        ON payment_events(user_id);

      CREATE TABLE IF NOT EXISTS processed_reward_batches (
        batch_id TEXT PRIMARY KEY,
        season_id TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS processed_reward_batches_created_at_idx
        ON processed_reward_batches(created_at);
    `);

    // Safe upgrade for existing SQLite databases missing global_xp or talent_ranks columns
    const columns = this.db.prepare('PRAGMA table_info(accounts)').all() as Array<{
      name?: string;
    }>;
    const columnNames = new Set(columns.map((c) => String(c.name ?? '')));
    if (!columnNames.has('global_xp')) {
      this.db.exec(
        'ALTER TABLE accounts ADD COLUMN global_xp INTEGER NOT NULL DEFAULT 0 CHECK (global_xp >= 0);'
      );
    }
    if (!columnNames.has('talent_ranks')) {
      this.db.exec(
        "ALTER TABLE accounts ADD COLUMN talent_ranks TEXT NOT NULL DEFAULT '{}';"
      );
    }
  }

  private createTxView(): IStorageTransaction {
    return {
      createAccount: async (profile) => this.insertAccountRaw(profile),
      getAccountById: async (id) => this.loadAccountByIdRaw(id),
      getAccountByUsername: async (username) =>
        this.loadAccountByUsernameRaw(username),
      updateAccount: async (profile) => this.updateAccountRaw(profile),
      getSeasonProgress: async (userId, seasonId) =>
        this.loadSeasonProgressRaw(userId, seasonId) ??
        defaultSeasonProgress(userId, seasonId),
      saveSeasonProgress: async (progress) =>
        this.saveSeasonProgressRaw(progress),
      getGuestProgress: async (guestTokenHash) =>
        this.loadGuestProgressRaw(guestTokenHash),
      upsertGuestProgress: async (progress) =>
        this.upsertGuestProgressRaw(progress),
      deleteExpiredGuests: async (olderThanMs) =>
        this.deleteExpiredGuestsRaw(olderThanMs),
      hasProcessedPaymentEvent: async (eventId) =>
        this.hasProcessedPaymentEventRaw(eventId),
      recordProcessedPaymentEvent: async (
        eventId,
        userId,
        gemsAdded,
        createdAt
      ) =>
        this.recordPaymentEventRaw(eventId, userId, gemsAdded, createdAt),
      grantBossKillRewardsBatch: async (params) =>
        this.applyRewardBatchRaw(params),
    };
  }

  public async transaction<T>(
    fn: (tx: IStorageTransaction) => Promise<T>
  ): Promise<T> {
    this.assertNotInActiveTx('transaction');
    return this.mutex.runExclusive(async () => {
      const useSavepoint = Boolean(this.db.isTransaction);
      const spName = useSavepoint ? `sp_${++this.savepointSeq}` : null;

      if (spName) {
        this.db.exec(`SAVEPOINT ${spName}`);
      } else {
        this.db.exec('BEGIN IMMEDIATE');
      }

      const tx = this.createTxView();
      try {
        const res = await this.txContext.run(true, () => fn(tx));
        if (spName) {
          this.db.exec(`RELEASE SAVEPOINT ${spName}`);
        } else {
          this.db.exec('COMMIT');
        }
        return res;
      } catch (err) {
        try {
          if (spName) {
            this.db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
            this.db.exec(`RELEASE SAVEPOINT ${spName}`);
          } else if (this.db.isTransaction !== false) {
            this.db.exec('ROLLBACK');
          }
        } catch (rollbackErr) {
          console.error(
            '[SqliteStorageRepository] ROLLBACK failed:',
            rollbackErr
          );
        }
        throw err;
      }
    });
  }

  private insertAccountRaw(profile: AccountProfile): AccountProfile {
    this.prepare(`
      INSERT INTO accounts (
        id, username, username_lower,
        boss_tokens, premium_gems, total_boss_kills,
        owned_cosmetics, equipped_skin, equipped_trail, active_boosts,
        global_xp, talent_ranks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      profile.id,
      profile.username,
      profile.username.toLowerCase(),
      profile.bossTokens,
      profile.premiumGems,
      profile.totalBossKills,
      JSON.stringify(profile.ownedCosmetics),
      profile.equippedSkin,
      profile.equippedTrail,
      JSON.stringify(profile.activeBoosts),
      profile.globalXp ?? 0,
      JSON.stringify(profile.talentRanks ?? {})
    );
    return cloneAccount(profile);
  }

  private loadAccountByIdRaw(userId: string): AccountProfile | null {
    const row = this.prepare('SELECT * FROM accounts WHERE id = ?').get(
      userId
    ) as Record<string, any> | undefined;
    return row ? mapAccountRow(row) : null;
  }

  private loadAccountByUsernameRaw(username: string): AccountProfile | null {
    const row = this.prepare(
      'SELECT * FROM accounts WHERE username_lower = ?'
    ).get(username.toLowerCase()) as Record<string, any> | undefined;
    return row ? mapAccountRow(row) : null;
  }

  private updateAccountRaw(profile: AccountProfile): void {
    const res = this.prepare(`
      UPDATE accounts SET
        username = ?,
        username_lower = ?,
        boss_tokens = ?,
        premium_gems = ?,
        total_boss_kills = ?,
        owned_cosmetics = ?,
        equipped_skin = ?,
        equipped_trail = ?,
        active_boosts = ?,
        global_xp = ?,
        talent_ranks = ?
      WHERE id = ?
    `).run(
      profile.username,
      profile.username.toLowerCase(),
      profile.bossTokens,
      profile.premiumGems,
      profile.totalBossKills,
      JSON.stringify(profile.ownedCosmetics),
      profile.equippedSkin,
      profile.equippedTrail,
      JSON.stringify(profile.activeBoosts),
      profile.globalXp ?? 0,
      JSON.stringify(profile.talentRanks ?? {}),
      profile.id
    );

    if (Number(res.changes) === 0) {
      throw new Error(`Account ${profile.id} not found.`);
    }
  }

  private loadSeasonProgressRaw(
    userId: string,
    seasonId: string
  ): SeasonProgress | null {
    const row = this.prepare(
      'SELECT * FROM season_progress WHERE user_id = ? AND season_id = ?'
    ).get(userId, seasonId) as Record<string, any> | undefined;
    return row ? mapSeasonRow(row) : null;
  }

  private saveSeasonProgressRaw(progress: SeasonProgress): void {
    this.prepare(`
      INSERT INTO season_progress (
        user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, season_id) DO UPDATE SET
        season_xp = excluded.season_xp,
        has_premium_pass = excluded.has_premium_pass,
        claimed_pass_tiers = excluded.claimed_pass_tiers
    `).run(
      progress.userId,
      progress.seasonId,
      progress.seasonXp,
      progress.hasPremiumPass ? 1 : 0,
      JSON.stringify(progress.claimedPassTiers)
    );
  }

  private loadGuestProgressRaw(guestTokenHash: string): GuestProgress | null {
    const row = this.prepare(
      'SELECT * FROM guest_progress WHERE guest_token_hash = ?'
    ).get(guestTokenHash) as Record<string, any> | undefined;
    return row ? mapGuestRow(row) : null;
  }

  private upsertGuestProgressRaw(progress: GuestProgress): void {
    this.prepare(`
      INSERT INTO guest_progress (
        guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(guest_token_hash) DO UPDATE SET
        boss_tokens = excluded.boss_tokens,
        season_xp = excluded.season_xp,
        last_seen_at = excluded.last_seen_at,
        claimed_by_user_id = excluded.claimed_by_user_id
    `).run(
      progress.guestTokenHash,
      progress.bossTokens,
      progress.seasonXp,
      progress.lastSeenAt,
      progress.claimedByUserId
    );
  }

  private deleteExpiredGuestsRaw(olderThanMs: number): number {
    const cutoff = normalizeGuestCutoff(olderThanMs);
    const result = this.prepare(
      'DELETE FROM guest_progress WHERE last_seen_at < ?'
    ).run(cutoff);
    return Number(result.changes);
  }

  private hasProcessedPaymentEventRaw(eventId: string): boolean {
    const row = this.prepare(
      'SELECT 1 FROM payment_events WHERE event_id = ?'
    ).get(eventId);
    return row !== undefined;
  }

  private recordPaymentEventRaw(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): boolean {
    const res = this.prepare(`
      INSERT INTO payment_events (event_id, user_id, gems_added, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(event_id) DO NOTHING
    `).run(eventId, userId, gemsAdded, createdAt);
    return Number(res.changes) > 0;
  }

  private applyRewardBatchRaw(params: BatchRewardParams): boolean {
    if (params.users.length === 0 && params.guests.length === 0) {
      return false;
    }

    if (params.batchId) {
      const batchRes = this.prepare(`
        INSERT INTO processed_reward_batches (batch_id, season_id, created_at)
        VALUES (?, ?, ?)
        ON CONFLICT(batch_id) DO NOTHING
      `).run(params.batchId, params.seasonId, params.nowMs);
      if (Number(batchRes.changes) === 0) {
        return false;
      }
    }

    const updateAccStmt = this.prepare(`
      UPDATE accounts
      SET boss_tokens = boss_tokens + ?,
          total_boss_kills = total_boss_kills + ?,
          global_xp = global_xp + ?
      WHERE id = ?
    `);

    const upsertSeasonStmt = this.prepare(`
      INSERT INTO season_progress (
        user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
      ) VALUES (?, ?, ?, 0, '[]')
      ON CONFLICT(user_id, season_id) DO UPDATE SET
        season_xp = season_progress.season_xp + excluded.season_xp
    `);

    const upsertGuestStmt = this.prepare(`
      INSERT INTO guest_progress (
        guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
      ) VALUES (?, ?, ?, ?, NULL)
      ON CONFLICT(guest_token_hash) DO UPDATE SET
        boss_tokens = CASE
          WHEN guest_progress.claimed_by_user_id IS NULL
          THEN guest_progress.boss_tokens + excluded.boss_tokens
          ELSE guest_progress.boss_tokens
        END,
        season_xp = CASE
          WHEN guest_progress.claimed_by_user_id IS NULL
          THEN guest_progress.season_xp + excluded.season_xp
          ELSE guest_progress.season_xp
        END,
        last_seen_at = CASE
          WHEN guest_progress.claimed_by_user_id IS NULL
          THEN MAX(guest_progress.last_seen_at, excluded.last_seen_at)
          ELSE guest_progress.last_seen_at
        END
    `);

    for (const u of params.users) {
      const res = updateAccStmt.run(
        u.bossTokens,
        u.bossKills,
        u.globalXp ?? 0,
        u.userId
      );
      if (Number(res.changes) > 0 && u.seasonXp > 0) {
        upsertSeasonStmt.run(u.userId, params.seasonId, u.seasonXp);
      }
    }

    for (const g of params.guests) {
      upsertGuestStmt.run(
        g.guestTokenHash,
        g.bossTokens,
        g.seasonXp,
        params.nowMs
      );
    }

    return true;
  }

  public async createAccount(profile: AccountProfile): Promise<AccountProfile> {
    this.assertNotInActiveTx('createAccount');
    return this.mutex.runExclusive(() => this.insertAccountRaw(profile));
  }

  public async getAccountById(id: string): Promise<AccountProfile | null> {
    this.assertNotInActiveTx('getAccountById');
    return this.mutex.runExclusive(() => this.loadAccountByIdRaw(id));
  }

  public async getAccountByUsername(
    username: string
  ): Promise<AccountProfile | null> {
    this.assertNotInActiveTx('getAccountByUsername');
    return this.mutex.runExclusive(() =>
      this.loadAccountByUsernameRaw(username)
    );
  }

  public async updateAccount(profile: AccountProfile): Promise<void> {
    this.assertNotInActiveTx('updateAccount');
    return this.mutex.runExclusive(() => this.updateAccountRaw(profile));
  }

  public async getSeasonProgress(
    userId: string,
    seasonId: string
  ): Promise<SeasonProgress> {
    this.assertNotInActiveTx('getSeasonProgress');
    return this.mutex.runExclusive(
      () =>
        this.loadSeasonProgressRaw(userId, seasonId) ??
        defaultSeasonProgress(userId, seasonId)
    );
  }

  public async saveSeasonProgress(progress: SeasonProgress): Promise<void> {
    this.assertNotInActiveTx('saveSeasonProgress');
    return this.mutex.runExclusive(() => this.saveSeasonProgressRaw(progress));
  }

  public async getGuestProgress(
    guestTokenHash: string
  ): Promise<GuestProgress | null> {
    this.assertNotInActiveTx('getGuestProgress');
    return this.mutex.runExclusive(() =>
      this.loadGuestProgressRaw(guestTokenHash)
    );
  }

  public async upsertGuestProgress(progress: GuestProgress): Promise<void> {
    this.assertNotInActiveTx('upsertGuestProgress');
    return this.mutex.runExclusive(() =>
      this.upsertGuestProgressRaw(progress)
    );
  }

  public async deleteExpiredGuests(olderThanMs: number): Promise<number> {
    this.assertNotInActiveTx('deleteExpiredGuests');
    return this.mutex.runExclusive(() =>
      this.deleteExpiredGuestsRaw(olderThanMs)
    );
  }

  public async hasProcessedPaymentEvent(eventId: string): Promise<boolean> {
    this.assertNotInActiveTx('hasProcessedPaymentEvent');
    return this.mutex.runExclusive(() =>
      this.hasProcessedPaymentEventRaw(eventId)
    );
  }

  public async recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): Promise<boolean> {
    this.assertNotInActiveTx('recordProcessedPaymentEvent');
    return this.mutex.runExclusive(() =>
      this.recordPaymentEventRaw(eventId, userId, gemsAdded, createdAt)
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
      if (this.closed) return;
      this.closed = true;
      this.stmtCache.clear();
      this.db.close();
    });
  }
}
