import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
type DatabaseSync = InstanceType<typeof DatabaseSync>;

export interface AccountProfile {
  id: string;
  username: string;
  passwordHash: string;
  bossTokens: number;
  premiumGems: number;
  totalBossKills: number;
  ownedCosmetics: string[];
  equippedSkin: string;
  equippedTrail: string;
  activeBoosts: string[];
}

export type PublicAccountProfile = Omit<AccountProfile, 'passwordHash'>;

export function toPublicProfile(account: AccountProfile): PublicAccountProfile {
  const { passwordHash: _hash, ...publicProfile } = account;
  return {
    ...publicProfile,
    ownedCosmetics: [...publicProfile.ownedCosmetics],
    activeBoosts: [...publicProfile.activeBoosts],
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

export interface Session {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}

export interface ProcessedPaymentEvent {
  eventId: string;
  userId: string;
  gemsAdded: number;
  createdAt: number;
}

export interface IStorageRepository {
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
  createSession(session: Session): void;
  getSession(tokenHash: string): Session | null;
  deleteSession(tokenHash: string): void;
  deleteExpiredSessions(nowMs: number): number;
  hasProcessedPaymentEvent(eventId: string): boolean;
  recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void;
  close(): void;
}

function cloneDeep<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

export class InMemoryStorageRepository implements IStorageRepository {
  private accounts = new Map<string, AccountProfile>();
  private seasonProgress = new Map<string, SeasonProgress>();
  private guestProgress = new Map<string, GuestProgress>();
  private sessions = new Map<string, Session>();
  private paymentEvents = new Map<string, ProcessedPaymentEvent>();

  public transaction<T>(fn: () => T): T {
    const snapAccounts = new Map(
      Array.from(this.accounts.entries()).map(([k, v]) => [k, cloneDeep(v)])
    );
    const snapSeason = new Map(
      Array.from(this.seasonProgress.entries()).map(([k, v]) => [k, cloneDeep(v)])
    );
    const snapGuest = new Map(
      Array.from(this.guestProgress.entries()).map(([k, v]) => [k, cloneDeep(v)])
    );
    const snapSessions = new Map(
      Array.from(this.sessions.entries()).map(([k, v]) => [k, cloneDeep(v)])
    );
    const snapPayment = new Map(
      Array.from(this.paymentEvents.entries()).map(([k, v]) => [k, cloneDeep(v)])
    );

    try {
      return fn();
    } catch (err) {
      this.accounts = snapAccounts;
      this.seasonProgress = snapSeason;
      this.guestProgress = snapGuest;
      this.sessions = snapSessions;
      this.paymentEvents = snapPayment;
      throw err;
    }
  }

  public createAccount(profile: AccountProfile): AccountProfile {
    const existing = this.getAccountByUsername(profile.username);
    if (existing) {
      throw new Error(`Account with username '${profile.username}' already exists.`);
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
    const cutoff =
      olderThanMs > 1_000_000_000 ? olderThanMs : Date.now() - olderThanMs;
    let count = 0;
    for (const [hash, gp] of Array.from(this.guestProgress.entries())) {
      if (gp.lastSeenAt < cutoff) {
        this.guestProgress.delete(hash);
        count++;
      }
    }
    return count;
  }

  public createSession(session: Session): void {
    this.sessions.set(session.tokenHash, cloneDeep(session));
  }

  public getSession(tokenHash: string): Session | null {
    const sess = this.sessions.get(tokenHash);
    return sess ? cloneDeep(sess) : null;
  }

  public deleteSession(tokenHash: string): void {
    this.sessions.delete(tokenHash);
  }

  public deleteExpiredSessions(nowMs: number): number {
    let count = 0;
    for (const [hash, sess] of Array.from(this.sessions.entries())) {
      if (sess.expiresAt <= nowMs) {
        this.sessions.delete(hash);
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
    this.paymentEvents.set(eventId, {
      eventId,
      userId,
      gemsAdded,
      createdAt,
    });
  }

  public close(): void {
    this.accounts.clear();
    this.seasonProgress.clear();
    this.guestProgress.clear();
    this.sessions.clear();
    this.paymentEvents.clear();
  }
}

export class SqliteStorageRepository implements IStorageRepository {
  private db: DatabaseSync;
  private txDepth = 0;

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

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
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

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES accounts(id) ON DELETE CASCADE
      );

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

  public createAccount(profile: AccountProfile): AccountProfile {
    const stmt = this.db.prepare(`
      INSERT INTO accounts (
        id, username, username_lower, password_hash,
        boss_tokens, premium_gems, total_boss_kills,
        owned_cosmetics, equipped_skin, equipped_trail, active_boosts
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      profile.id,
      profile.username,
      profile.username.toLowerCase(),
      profile.passwordHash,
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

  public getAccountById(id: string): AccountProfile | null {
    const stmt = this.db.prepare('SELECT * FROM accounts WHERE id = ?');
    const row = stmt.get(id) as Record<string, any> | undefined;
    if (!row) return null;
    return this.mapAccountRow(row);
  }

  public getAccountByUsername(username: string): AccountProfile | null {
    const stmt = this.db.prepare(
      'SELECT * FROM accounts WHERE username_lower = ?'
    );
    const row = stmt.get(username.toLowerCase()) as Record<string, any> | undefined;
    if (!row) return null;
    return this.mapAccountRow(row);
  }

  public updateAccount(profile: AccountProfile): void {
    const stmt = this.db.prepare(`
      UPDATE accounts SET
        username = ?,
        username_lower = ?,
        password_hash = ?,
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
      profile.passwordHash,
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

  public getSeasonProgress(userId: string, seasonId: string): SeasonProgress {
    const stmt = this.db.prepare(
      'SELECT * FROM season_progress WHERE user_id = ? AND season_id = ?'
    );
    const row = stmt.get(userId, seasonId) as Record<string, any> | undefined;
    if (!row) {
      return {
        userId,
        seasonId,
        seasonXp: 0,
        hasPremiumPass: false,
        claimedPassTiers: [],
      };
    }

    return {
      userId: row.user_id,
      seasonId: row.season_id,
      seasonXp: Number(row.season_xp),
      hasPremiumPass: Boolean(row.has_premium_pass),
      claimedPassTiers: JSON.parse(row.claimed_pass_tiers as string),
    };
  }

  public saveSeasonProgress(progress: SeasonProgress): void {
    const stmt = this.db.prepare(`
      INSERT INTO season_progress (
        user_id, season_id, season_xp, has_premium_pass, claimed_pass_tiers
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, season_id) DO UPDATE SET
        season_xp = excluded.season_xp,
        has_premium_pass = excluded.has_premium_pass,
        claimed_pass_tiers = excluded.claimed_pass_tiers
    `);

    stmt.run(
      progress.userId,
      progress.seasonId,
      progress.seasonXp,
      progress.hasPremiumPass ? 1 : 0,
      JSON.stringify(progress.claimedPassTiers)
    );
  }

  public getGuestProgress(guestTokenHash: string): GuestProgress | null {
    const stmt = this.db.prepare(
      'SELECT * FROM guest_progress WHERE guest_token_hash = ?'
    );
    const row = stmt.get(guestTokenHash) as Record<string, any> | undefined;
    if (!row) return null;

    return {
      guestTokenHash: row.guest_token_hash,
      bossTokens: Number(row.boss_tokens),
      seasonXp: Number(row.season_xp),
      lastSeenAt: Number(row.last_seen_at),
      claimedByUserId: row.claimed_by_user_id ?? null,
    };
  }

  public upsertGuestProgress(progress: GuestProgress): void {
    const stmt = this.db.prepare(`
      INSERT INTO guest_progress (
        guest_token_hash, boss_tokens, season_xp, last_seen_at, claimed_by_user_id
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(guest_token_hash) DO UPDATE SET
        boss_tokens = excluded.boss_tokens,
        season_xp = excluded.season_xp,
        last_seen_at = excluded.last_seen_at,
        claimed_by_user_id = excluded.claimed_by_user_id
    `);

    stmt.run(
      progress.guestTokenHash,
      progress.bossTokens,
      progress.seasonXp,
      progress.lastSeenAt,
      progress.claimedByUserId
    );
  }

  public deleteExpiredGuests(olderThanMs: number): number {
    const cutoff =
      olderThanMs > 1_000_000_000 ? olderThanMs : Date.now() - olderThanMs;
    const stmt = this.db.prepare(
      'DELETE FROM guest_progress WHERE last_seen_at < ?'
    );
    const result = stmt.run(cutoff);
    return Number(result.changes);
  }

  public createSession(session: Session): void {
    const stmt = this.db.prepare(`
      INSERT INTO sessions (token_hash, user_id, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT(token_hash) DO UPDATE SET
        user_id = excluded.user_id,
        expires_at = excluded.expires_at
    `);

    stmt.run(session.tokenHash, session.userId, session.expiresAt);
  }

  public getSession(tokenHash: string): Session | null {
    const stmt = this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?');
    const row = stmt.get(tokenHash) as Record<string, any> | undefined;
    if (!row) return null;

    return {
      tokenHash: row.token_hash,
      userId: row.user_id,
      expiresAt: Number(row.expires_at),
    };
  }

  public deleteSession(tokenHash: string): void {
    const stmt = this.db.prepare('DELETE FROM sessions WHERE token_hash = ?');
    stmt.run(tokenHash);
  }

  public deleteExpiredSessions(nowMs: number): number {
    const stmt = this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
    const result = stmt.run(nowMs);
    return Number(result.changes);
  }

  public hasProcessedPaymentEvent(eventId: string): boolean {
    const stmt = this.db.prepare(
      'SELECT 1 FROM payment_events WHERE event_id = ?'
    );
    const row = stmt.get(eventId);
    return row !== undefined;
  }

  public recordProcessedPaymentEvent(
    eventId: string,
    userId: string,
    gemsAdded: number,
    createdAt: number
  ): void {
    const stmt = this.db.prepare(`
      INSERT INTO payment_events (event_id, user_id, gems_added, created_at)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(eventId, userId, gemsAdded, createdAt);
  }

  public close(): void {
    this.db.close();
  }

  private mapAccountRow(row: Record<string, any>): AccountProfile {
    return {
      id: row.id,
      username: row.username,
      passwordHash: row.password_hash,
      bossTokens: Number(row.boss_tokens),
      premiumGems: Number(row.premium_gems),
      totalBossKills: Number(row.total_boss_kills),
      ownedCosmetics: JSON.parse(row.owned_cosmetics as string),
      equippedSkin: row.equipped_skin,
      equippedTrail: row.equipped_trail,
      activeBoosts: JSON.parse(row.active_boosts as string),
    };
  }
}
