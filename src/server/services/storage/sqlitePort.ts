import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  cloneDeep,
  mapAccountRow,
  mapGuestRow,
  mapPaymentRow,
  mapSeasonRow,
  normalizeGuestCutoff,
} from './mappers.js';
import type {
  AccountProfile,
  AuthDatabaseTarget,
  BatchRewardParams,
  GuestProgress,
  IPersistencePort,
  IStorageRepository,
  PersistenceSnapshot,
  ProcessedPaymentEvent,
  SeasonProgress,
  SqliteDatabaseSync,
  SqliteStatementSync,
} from './types.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (path: string) => SqliteDatabaseSync;
};

export class SqlitePort implements IPersistencePort {
  private readonly db: SqliteDatabaseSync;
  private txDepth = 0;
  private stmtCache = new Map<string, SqliteStatementSync>();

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

    this.initSchema();
  }

  public init(): void {
    // Schema initialized synchronously in constructor
  }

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

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL UNIQUE,
        boss_tokens INTEGER NOT NULL DEFAULT 0,
        premium_gems INTEGER NOT NULL DEFAULT 0,
        total_boss_kills INTEGER NOT NULL DEFAULT 0,
        owned_cosmetics TEXT NOT NULL DEFAULT '[]',
        equipped_skin TEXT NOT NULL DEFAULT 'default',
        equipped_trail TEXT NOT NULL DEFAULT 'none',
        active_boosts TEXT NOT NULL DEFAULT '[]'
      );

      CREATE TABLE IF NOT EXISTS season_progress (
        user_id TEXT NOT NULL,
        season_id TEXT NOT NULL,
        season_xp INTEGER NOT NULL DEFAULT 0,
        has_premium_pass INTEGER NOT NULL DEFAULT 0,
        claimed_pass_tiers TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (user_id, season_id),
        FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS guest_progress (
        guest_token_hash TEXT PRIMARY KEY,
        boss_tokens INTEGER NOT NULL DEFAULT 0,
        season_xp INTEGER NOT NULL DEFAULT 0,
        last_seen_at INTEGER NOT NULL,
        claimed_by_user_id TEXT DEFAULT NULL
      );

      CREATE INDEX IF NOT EXISTS guest_progress_last_seen_at_idx
        ON guest_progress(last_seen_at);

      CREATE TABLE IF NOT EXISTS payment_events (
        event_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        gems_added INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  public transaction<T>(fn: () => T): T {
    if (this.txDepth === 0) {
      this.db.exec('BEGIN IMMEDIATE');
    } else {
      this.db.exec(`SAVEPOINT sp_${this.txDepth}`);
    }
    this.txDepth++;

    try {
      const res = fn();
      this.txDepth--;
      if (this.txDepth === 0) {
        this.db.exec('COMMIT');
      } else {
        this.db.exec(`RELEASE SAVEPOINT sp_${this.txDepth}`);
      }
      return res;
    } catch (err) {
      this.txDepth--;
      if (this.txDepth === 0) {
        this.db.exec('ROLLBACK');
      } else {
        this.db.exec(`ROLLBACK TO SAVEPOINT sp_${this.txDepth}`);
      }
      throw err;
    }
  }

  public loadAll(): PersistenceSnapshot {
    const accounts = (
      this.prepare('SELECT * FROM accounts').all() as Record<string, any>[]
    ).map(mapAccountRow);
    const seasonProgress = (
      this.prepare('SELECT * FROM season_progress').all() as Record<
        string,
        any
      >[]
    ).map(mapSeasonRow);
    const guestProgress = (
      this.prepare('SELECT * FROM guest_progress').all() as Record<
        string,
        any
      >[]
    ).map(mapGuestRow);
    const paymentEvents = (
      this.prepare('SELECT * FROM payment_events').all() as Record<
        string,
        any
      >[]
    ).map(mapPaymentRow);

    return { accounts, seasonProgress, guestProgress, paymentEvents };
  }

  public insertAccount(profile: AccountProfile): AccountProfile {
    const stmt = this.prepare(`
      INSERT INTO accounts (
        id, username, username_lower,
        boss_tokens, premium_gems, total_boss_kills,
        owned_cosmetics, equipped_skin, equipped_trail, active_boosts
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      profile.id,
      profile.username,
      profile.username.toLowerCase(),
      profile.bossTokens,
      profile.premiumGems,
      profile.totalBossKills,
      JSON.stringify(profile.ownedCosmetics),
      profile.equippedSkin,
      profile.equippedTrail,
      JSON.stringify(profile.activeBoosts)
    );

    return cloneDeep(profile);
  }

  public upsertAccount(profile: AccountProfile): void {
    const stmt = this.prepare(`
      INSERT INTO accounts (
        id, username, username_lower,
        boss_tokens, premium_gems, total_boss_kills,
        owned_cosmetics, equipped_skin, equipped_trail, active_boosts
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        username = excluded.username,
        username_lower = excluded.username_lower,
        boss_tokens = excluded.boss_tokens,
        premium_gems = excluded.premium_gems,
        total_boss_kills = excluded.total_boss_kills,
        owned_cosmetics = excluded.owned_cosmetics,
        equipped_skin = excluded.equipped_skin,
        equipped_trail = excluded.equipped_trail,
        active_boosts = excluded.active_boosts
    `);

    stmt.run(
      profile.id,
      profile.username,
      profile.username.toLowerCase(),
      profile.bossTokens,
      profile.premiumGems,
      profile.totalBossKills,
      JSON.stringify(profile.ownedCosmetics),
      profile.equippedSkin,
      profile.equippedTrail,
      JSON.stringify(profile.activeBoosts)
    );
  }

  public updateAccount(profile: AccountProfile): void {
    const stmt = this.prepare(`
      UPDATE accounts SET
        username = ?,
        username_lower = ?,
        boss_tokens = ?,
        premium_gems = ?,
        total_boss_kills = ?,
        owned_cosmetics = ?,
        equipped_skin = ?,
        equipped_trail = ?,
        active_boosts = ?
      WHERE id = ?
    `);

    stmt.run(
      profile.username,
      profile.username.toLowerCase(),
      profile.bossTokens,
      profile.premiumGems,
      profile.totalBossKills,
      JSON.stringify(profile.ownedCosmetics),
      profile.equippedSkin,
      profile.equippedTrail,
      JSON.stringify(profile.activeBoosts),
      profile.id
    );
  }

  public loadAccountById(userId: string): AccountProfile | null {
    const row = this.prepare('SELECT * FROM accounts WHERE id = ?').get(
      userId
    ) as Record<string, any> | undefined;
    return row ? mapAccountRow(row) : null;
  }

  public loadAccountByUsername(username: string): AccountProfile | null {
    const row = this.prepare(
      'SELECT * FROM accounts WHERE username_lower = ?'
    ).get(username.toLowerCase()) as Record<string, any> | undefined;
    return row ? mapAccountRow(row) : null;
  }

  public loadSeasonProgress(
    userId: string,
    seasonId: string
  ): SeasonProgress | null {
    const row = this.prepare(
      'SELECT * FROM season_progress WHERE user_id = ? AND season_id = ?'
    ).get(userId, seasonId) as Record<string, any> | undefined;
    return row ? mapSeasonRow(row) : null;
  }

  public saveSeasonProgress(progress: SeasonProgress): void {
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

  public loadGuestProgress(guestTokenHash: string): GuestProgress | null {
    const row = this.prepare(
      'SELECT * FROM guest_progress WHERE guest_token_hash = ?'
    ).get(guestTokenHash) as Record<string, any> | undefined;
    return row ? mapGuestRow(row) : null;
  }

  public upsertGuestProgress(progress: GuestProgress): void {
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

  public deleteExpiredGuests(cutoffMs: number): void {
    this.deleteExpiredGuestsCount(cutoffMs);
  }

  public deleteExpiredGuestsCount(cutoffMs: number): number {
    const result = this.prepare(
      'DELETE FROM guest_progress WHERE last_seen_at < ?'
    ).run(cutoffMs);
    return Number(result.changes);
  }

  public hasProcessedPaymentEvent(eventId: string): boolean {
    const row = this.prepare(
      'SELECT 1 FROM payment_events WHERE event_id = ?'
    ).get(eventId);
    return row !== undefined;
  }

  public recordPaymentEvent(event: ProcessedPaymentEvent): void {
    this.prepare(`
      INSERT INTO payment_events (event_id, user_id, gems_added, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(event_id) DO NOTHING
    `).run(event.eventId, event.userId, event.gemsAdded, event.createdAt);
  }

  public applyRewardBatch(params: BatchRewardParams): void {
    if (params.users.length === 0 && params.guests.length === 0) return;

    const updateAccStmt = this.prepare(`
      UPDATE accounts
      SET boss_tokens = boss_tokens + ?,
          total_boss_kills = total_boss_kills + ?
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

    this.transaction(() => {
      for (const u of params.users) {
        const res = updateAccStmt.run(u.bossTokens, u.bossKills, u.userId);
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
    });
  }

  public close(): void {
    this.stmtCache.clear();
    this.db.close();
  }
}

/**
 * Synchronous SQLite repository backed directly by SqlitePort (used for
 * direct transactional tests without write-behind deferral).
 */
export class SqliteStorageRepository implements IStorageRepository {
  private readonly port: SqlitePort;

  constructor(dbPath: string = 'data/game.db') {
    this.port = new SqlitePort(dbPath);
  }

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
    return this.port.getAuthDatabaseTarget();
  }

  public getSqliteDb(): SqliteDatabaseSync {
    return this.port.getSqliteDb();
  }

  public transaction<T>(fn: () => T): T {
    return this.port.transaction(fn);
  }

  public createAccount(profile: AccountProfile): AccountProfile {
    return this.port.insertAccount(profile);
  }

  public getAccountById(id: string): AccountProfile | null {
    return this.port.loadAccountById(id);
  }

  public getAccountByUsername(username: string): AccountProfile | null {
    return this.port.loadAccountByUsername(username);
  }

  public updateAccount(profile: AccountProfile): void {
    this.port.updateAccount(profile);
  }

  public getSeasonProgress(userId: string, seasonId: string): SeasonProgress {
    return (
      this.port.loadSeasonProgress(userId, seasonId) ?? {
        userId,
        seasonId,
        seasonXp: 0,
        hasPremiumPass: false,
        claimedPassTiers: [],
      }
    );
  }

  public saveSeasonProgress(progress: SeasonProgress): void {
    this.port.saveSeasonProgress(progress);
  }

  public getGuestProgress(guestTokenHash: string): GuestProgress | null {
    return this.port.loadGuestProgress(guestTokenHash);
  }

  public upsertGuestProgress(progress: GuestProgress): void {
    this.port.upsertGuestProgress(progress);
  }

  public deleteExpiredGuests(olderThanMs: number): number {
    return this.port.deleteExpiredGuestsCount(normalizeGuestCutoff(olderThanMs));
  }

  public hasProcessedPaymentEvent(eventId: string): boolean {
    return this.port.hasProcessedPaymentEvent(eventId);
  }

  public recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void {
    this.port.recordPaymentEvent({ eventId, userId, gemsAdded, createdAt });
  }

  public grantBossKillRewardsBatch(params: BatchRewardParams): void {
    this.port.applyRewardBatch(params);
  }

  public close(): void {
    this.port.close();
  }
}
